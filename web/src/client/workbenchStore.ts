/** Shared reactive workbench store synchronizing sidebar, center conversation/setup, rightbar, and overlays. */
import { useSyncExternalStore } from 'react'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { StartSessionOptions } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { buildWorkItemPrompt, normalizeWorkItemFilterData, repositoryPathOf, unwrapList } from './normalize.ts'
import { toWorkbenchFailure, type WorkbenchApiClient } from './api.ts'
import {
  loadPersistedState,
  readBinding,
  savePersistedState,
  upsertBinding,
  type PersistedWorkbenchState,
} from './storage.ts'
import type {
  EnterpriseSummary,
  IssuePageSnapshot,
  IssuePageCacheEntry,
  LocalProjectBinding,
  ProgramSummary,
  ProjectDataSnapshot,
  RecentProjectRef,
  WorkbenchFailure,
  WorkbenchUser,
  WorkItemCategory,
  WorkItemFilterData,
  WorkItemDetailSnapshot,
  WorkItemDetailSection,
  WorkItemSummary,
  WorkItemSessionSummary,
} from './types.ts'

export const OVERVIEW_PANEL_ID = 'gitee-workbench' as MainPanelId
export const REQUIREMENTS_PANEL_ID = 'gitee-requirements' as MainPanelId
export const TASKS_PANEL_ID = 'gitee-tasks' as MainPanelId
export const BUGS_PANEL_ID = 'gitee-bugs' as MainPanelId
export const REPOSITORIES_PANEL_ID = 'gitee-repositories' as MainPanelId
export const KNOWLEDGE_PANEL_ID = 'gitee-knowledge' as MainPanelId
export const PANEL_ID = OVERVIEW_PANEL_ID
export const AUTO_REFRESH_INTERVAL_MS = 5 * 60_000
export const WORK_ITEM_DRAFT_RENEW_INTERVAL_MS = 5 * 60_000
export const DEFAULT_ISSUES_PER_PAGE = 20

function toWorkItemSessionSummary(item: WorkItemSummary): WorkItemSessionSummary {
  return {
    ident: item.ident,
    title: item.title,
    category: item.category,
    typeLabel: item.typeLabel,
    stateName: item.stateName,
    ...(item.assigneeName === undefined ? {} : { assigneeName: item.assigneeName }),
  }
}

function detailSectionValue(section: WorkItemDetailSection, value: unknown): Partial<WorkItemDetailSnapshot> {
  if (section === 'related') return { relatedIssues: value }
  if (section === 'reviews') return { pullRequests: value }
  if (section === 'attachments') return { attachments: value }
  if (section === 'notes') return { notes: value }
  return { operationLogs: value }
}

export type WorkbenchPhase =
  | 'booting'
  | 'oauth'
  | 'enterprises'
  | 'mcp-token'
  | 'programs'
  | 'bind-directory'
  | 'recovering'
  | 'recovery-error'
  | 'workbench'

export type WorkItemFilter = 'all' | WorkItemCategory

export interface WorkbenchBridge {
  readonly api: WorkbenchApiClient
  readonly createWorkspace: (input: { path: string }) => Promise<{ readonly workspaceId: WorkspaceId; readonly path: string }>
  readonly connectWorkspace: (workspaceId: WorkspaceId) => Promise<SessionId>
  readonly createSession?: (workspaceId: WorkspaceId, sessionId: SessionId) => Promise<SessionId>
  readonly retainSession?: (sessionId: SessionId) => import('@deepseek-ai/dsh-api-session-controller/client').SessionReference
  readonly sendSessionMessage: (sessionId: SessionId, text: string) => Promise<void>
  readonly refreshSessions: () => Promise<void>
  readonly openSession: (sessionId: SessionId) => void
  readonly forkSession: (sessionId: SessionId, onCreated?: (childSessionId: SessionId) => void) => Promise<SessionId>
  readonly archiveSession: (sessionId: SessionId) => Promise<void>
  readonly unarchiveSession: (sessionId: SessionId) => Promise<void>
  readonly pinSession: (sessionId: SessionId) => Promise<void>
  readonly unpinSession: (sessionId: SessionId) => Promise<void>
  readonly startSession: (workspaceId: WorkspaceId, options?: StartSessionOptions) => void
  readonly selectPanel: (panelId: MainPanelId | null) => void
  readonly openRightbar: (track: boolean, fullscreen: boolean) => void
  readonly closeRightbar: () => void
  readonly toggleSidebar: () => void
  readonly navigateExternal?: (url: string) => void
}

export interface ActiveProjectContext {
  readonly enterprise: EnterpriseSummary
  readonly program: ProgramSummary
  readonly binding: LocalProjectBinding
}

export interface WorkbenchSnapshot {
  readonly phase: WorkbenchPhase
  readonly user: WorkbenchUser | null
  readonly mcpTokenConfigured: boolean
  readonly oauthClientIdHint: string | undefined
  readonly oauthSecretConfigured: boolean
  readonly desktopHost: boolean
  readonly oauthRedirectUri: string | undefined
  readonly oauthAuthorizationUrl: string | undefined
  readonly oauthNotice: 'success' | 'failed' | undefined
  readonly persisted: PersistedWorkbenchState
  readonly enterprises: readonly EnterpriseSummary[]
  readonly selectedEnterprise: EnterpriseSummary | undefined
  readonly programs: readonly ProgramSummary[]
  readonly menuChoicesLoading: boolean
  readonly menuChoicesError: boolean
  readonly menuChoiceEnterpriseId: number | undefined
  readonly programSearch: string
  readonly pendingProgram: ProgramSummary | undefined
  readonly mcpReturnTarget: 'programs' | 'recover'
  readonly activeProject: ActiveProjectContext | undefined
  readonly projectData: ProjectDataSnapshot | undefined
  readonly issuePage: IssuePageSnapshot | undefined
  readonly issuePageCache: readonly IssuePageCacheEntry[]
  readonly issuesPageNumber: number
  readonly categoryFilter: WorkItemFilter
  readonly issueQuery: string
  readonly selectedWorkItemId: string | number | undefined
  readonly workItemSessions: Readonly<Record<string, readonly SessionId[]>>
  readonly workItemSessionSummaries: Readonly<Record<string, WorkItemSessionSummary>>
  readonly workItemDetail: WorkItemDetailSnapshot | undefined
  readonly workItemDetailLoading: boolean
  readonly workItemDetailError: WorkbenchFailure | undefined
  readonly workItemFilters: WorkItemFilterData
  readonly workItemFilterLoading: boolean
  readonly workItemFilterError: WorkbenchFailure | undefined
  readonly assigneeFilter: string
  readonly stateFilter: string
  readonly busyAction: string | null
  readonly error: WorkbenchFailure | undefined
  readonly recoveryError: WorkbenchFailure | undefined
}

function consumeOAuthQueryNotice(): 'success' | 'failed' | undefined {
  if (typeof window === 'undefined' || typeof window.location?.href !== 'string') return undefined
  const url = new URL(window.location.href)
  const flag = url.searchParams.get('gitee-ent-workbench')
  if (flag !== 'oauth-success' && flag !== 'oauth-failed') return undefined
  url.searchParams.delete('gitee-ent-workbench')
  const cleaned = `${url.pathname}${url.search}${url.hash}`
  window.history.replaceState({}, '', cleaned || '/')
  return flag === 'oauth-success' ? 'success' : 'failed'
}

export function isAbsolutePath(path: string): boolean {
  const trimmed = path.trim()
  return trimmed.startsWith('/') || /^[A-Za-z]:[\\/]/.test(trimmed) || trimmed.startsWith('\\\\')
}

function isInvalidWorkspacePath(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('rpcError' in error)) return false
  const rpcError = error.rpcError
  return typeof rpcError === 'object' && rpcError !== null
    && 'code' in rpcError && rpcError.code === 'workspace/invalid-path'
}

export function createWorkbenchStore(bridge: WorkbenchBridge) {
  let state: WorkbenchSnapshot = {
    phase: 'booting',
    user: null,
    mcpTokenConfigured: false,
    oauthClientIdHint: undefined,
    oauthSecretConfigured: false,
    desktopHost: false,
    oauthRedirectUri: undefined,
    oauthAuthorizationUrl: undefined,
    oauthNotice: consumeOAuthQueryNotice(),
    persisted: loadPersistedState(),
    enterprises: [],
    selectedEnterprise: undefined,
    programs: [],
    menuChoicesLoading: false,
    menuChoicesError: false,
    menuChoiceEnterpriseId: undefined,
    programSearch: '',
    pendingProgram: undefined,
    mcpReturnTarget: 'programs',
    activeProject: undefined,
    projectData: undefined,
    issuePage: undefined,
    issuePageCache: [],
    issuesPageNumber: 1,
    categoryFilter: 'all',
    issueQuery: '',
    selectedWorkItemId: undefined,
    workItemSessions: {},
    workItemSessionSummaries: {},
    workItemDetail: undefined,
    workItemDetailLoading: false,
    workItemDetailError: undefined,
    workItemFilters: { assignees: [], statesByCategory: { requirement: [], task: [], bug: [] } },
    workItemFilterLoading: false,
    workItemFilterError: undefined,
    assigneeFilter: '',
    stateFilter: '',
    busyAction: null,
    error: undefined,
    recoveryError: undefined,
  }

  const listeners = new Set<() => void>()
  const pendingWorkItemComposerBindings = new Map<SessionId, {
    readonly enterpriseId: number
    readonly programId: number
    readonly workItemId: number | string
    readonly repositoryPaths: readonly string[]
    readonly context: string
    readonly workspaceId: WorkspaceId
    readonly draftId: string
    readonly stopDiscard: () => void
    readonly stopLease: () => void
    discard: () => void
    readonly cleanupHostDraft: () => Promise<void>
    discardRequested: boolean
  }>()
  // The native composer can reuse one blank session across work-item selections.
  let preparingComposer = Promise.resolve()
  const pendingForkBindings = new Map<SessionId, Promise<void>>()
  const boundForkSessions = new Set<SessionId>()
  let disposed = false
  let bootstrapRevision = 0
  let settingsOpener: ((sectionId?: string) => void) | undefined
  let refreshTimer: number | undefined
  let oauthPollTimer: number | undefined
  let issueQueryRevision = 0
  let initialPanelSyncComplete = false
  const filterDataByProjectKey = new Map<string, WorkItemFilterData>()
  const filterDataFailureByProjectKey = new Map<string, WorkbenchFailure>()
  const filterDataLoads = new Map<string, Promise<void>>()
  let displayedFilterProjectKey: string | undefined
  const workItemDetailCache = new Map<string, WorkItemDetailSnapshot>()
  const workItemDetailLoads = new Map<string, Promise<WorkItemDetailSnapshot>>()
  const workItemDetailSectionLoads = new Map<string, Promise<{ readonly data: unknown; readonly version: number }>>()
  const workItemDetailSectionVersions = new Map<string, number>()
  let detailRequestRevision = 0

  const cachedIssuePage = (category: WorkItemFilter, search: string, page: number): IssuePageSnapshot | undefined => {
    const enterpriseId = state.activeProject?.enterprise.id
    const programId = state.activeProject?.program.id
    const entry = state.issuePageCache.find(candidate => candidate.category === category
      && candidate.enterpriseId === enterpriseId && candidate.programId === programId
      && candidate.search === search && candidate.page === page)
    return entry?.snapshot
  }

  const cacheIssuePage = (category: WorkItemFilter, search: string, page: number, snapshot: IssuePageSnapshot): void => {
    const active = state.activeProject
    if (active === undefined) return
    const next = state.issuePageCache.filter(entry => !(entry.enterpriseId === active.enterprise.id
      && entry.programId === active.program.id && entry.category === category
      && entry.search === search && entry.page === page))
    patchState({ issuePageCache: [...next, {
      enterpriseId: active.enterprise.id,
      programId: active.program.id,
      category,
      search,
      page,
      snapshot,
    }] })
  }

  const currentIssueCacheKey = (search: string): string =>
    `${search}\u0000${state.assigneeFilter}\u0000${state.stateFilter}`

  /** Load filter metadata once per project, keeping it separate from list errors. */
  const loadWorkItemFilterDataForProject = async (force: boolean): Promise<void> => {
    const active = state.activeProject
    if (active === undefined) return
    const projectKey = String(active.enterprise.id) + ':' + active.program.id
    const cachedFilters = filterDataByProjectKey.get(projectKey)
    const cachedError = filterDataFailureByProjectKey.get(projectKey)
    const projectChanged = displayedFilterProjectKey !== projectKey
    displayedFilterProjectKey = projectKey
    const existingLoad = filterDataLoads.get(projectKey)
    if (existingLoad !== undefined) {
      if (projectChanged || !state.workItemFilterLoading || state.workItemFilterError !== undefined) {
        patchState({
          workItemFilters: cachedFilters ?? { assignees: [], statesByCategory: { requirement: [], task: [], bug: [] } },
          workItemFilterLoading: true,
          workItemFilterError: undefined,
        })
      }
      return existingLoad
    }
    if (!force && (cachedFilters !== undefined || cachedError !== undefined)) {
      if (projectChanged || (cachedFilters !== undefined && state.workItemFilters !== cachedFilters)
        || state.workItemFilterError !== cachedError || state.workItemFilterLoading) {
        patchState({
          workItemFilters: cachedFilters ?? { assignees: [], statesByCategory: { requirement: [], task: [], bug: [] } },
          workItemFilterLoading: false,
          workItemFilterError: cachedError,
        })
      }
      return
    }

    const isCurrentProject = () => {
      const current = state.activeProject
      return current !== undefined && String(current.enterprise.id) + ':' + current.program.id === projectKey
    }
    const loadMembers = async (): Promise<unknown[]> => {
      const members: unknown[] = []
      const perPage = 100
      let page = 1
      let totalCount: number | undefined
      while (true) {
        const result = await bridge.api.listEnterpriseMembers(active.enterprise.id, { page, per_page: perPage })
        const batch = unwrapList(result.members)
        members.push(...batch.items)
        totalCount = batch.totalCount ?? totalCount
        if (batch.items.length === 0 || (totalCount !== undefined
          ? members.length >= totalCount
          : batch.items.length < perPage)) break
        page += 1
      }
      return members
    }

    patchState({
      workItemFilters: cachedFilters ?? { assignees: [], statesByCategory: { requirement: [], task: [], bug: [] } },
      workItemFilterLoading: true,
      workItemFilterError: undefined,
    })

    const load = (async () => {
      const [membersResult, typesResult] = await Promise.allSettled([
        loadMembers(),
        bridge.api.listIssueTypes(active.enterprise.id, { program_id: active.program.id, page: 1, per_page: 100 }),
      ])
      const failures: unknown[] = []
      const members = membersResult.status === 'fulfilled' ? membersResult.value : []
      if (membersResult.status === 'rejected') failures.push(membersResult.reason)

      const typeItems = typesResult.status === 'fulfilled' ? unwrapList(typesResult.value.types).items : []
      if (typesResult.status === 'rejected') failures.push(typesResult.reason)
      const categoryTypeIds = new Map<'requirement' | 'task' | 'bug', number[]>()
      for (const value of typeItems) {
        if (typeof value !== 'object' || value === null) continue
        const type = value as Record<string, unknown>
        const category = type.category
        const id = typeof type.id === 'number' ? type.id : typeof type.id === 'string' ? Number(type.id) : undefined
        if ((category === 'requirement' || category === 'task' || category === 'bug') && id !== undefined && Number.isSafeInteger(id)) {
          categoryTypeIds.set(category, [...(categoryTypeIds.get(category) ?? []), id])
        }
      }
      const stateEntries = await Promise.all((['requirement', 'task', 'bug'] as const).map(async category => {
        const typeIds = categoryTypeIds.get(category) ?? []
        const results = await Promise.allSettled(typeIds.map(typeId =>
          bridge.api.listIssueTypeStates(active.enterprise.id, typeId, { page: 1, per_page: 100 })))
        const categoryStates = results.flatMap(result => {
          if (result.status === 'rejected') {
            failures.push(result.reason)
            return []
          }
          return unwrapList(result.value.states).items
        })
        return [category, categoryStates] as const
      }))

      if (disposed) return
      const filters = normalizeWorkItemFilterData(members, Object.fromEntries(stateEntries) as Record<'requirement' | 'task' | 'bug', unknown>)
      filterDataByProjectKey.set(projectKey, filters)
      const failure = failures.length > 0 ? toWorkbenchFailure(failures[0]) : undefined
      if (failure === undefined) filterDataFailureByProjectKey.delete(projectKey)
      else filterDataFailureByProjectKey.set(projectKey, failure)
      if (!isCurrentProject()) return
      patchState({
        workItemFilters: filters,
        workItemFilterLoading: false,
        workItemFilterError: failure,
      })
    })().catch(error => {
      if (disposed) return
      const failure = toWorkbenchFailure(error)
      filterDataFailureByProjectKey.set(projectKey, failure)
      if (!isCurrentProject()) return
      patchState({ workItemFilterLoading: false, workItemFilterError: failure })
    }).finally(() => {
      filterDataLoads.delete(projectKey)
    })
    filterDataLoads.set(projectKey, load)
    return load
  }

  const loadWorkItemFilterData = (): Promise<void> => loadWorkItemFilterDataForProject(false)
  const retryWorkItemFilterData = (): Promise<void> => loadWorkItemFilterDataForProject(true)

  const refreshOverviewIfCountsDrift = async (
    snapshot: IssuePageSnapshot,
    search: string,
    category: WorkItemFilter,
  ): Promise<IssuePageSnapshot> => {
    if (search || state.assigneeFilter || state.stateFilter || state.projectData?.overview === undefined) return snapshot
    const categoryCounts = state.projectData.overview.categoryCounts
    const expectedCount = category === 'all'
      ? state.projectData.overview.totalCount
      : category === 'other' ? undefined : categoryCounts?.[category]
    if (expectedCount === undefined || snapshot.totalCount === expectedCount) return snapshot

    const active = state.activeProject
    if (active === undefined) return snapshot
    const refreshedOverview = await bridge.api.loadProjectOverview(active.enterprise.id, active.program.id)
    const refreshedPage = await bridge.api.listIssues(active.enterprise.id, active.program.id, {
      page: snapshot.page,
      perPage: snapshot.perPage,
      ...(category === 'all' ? {} : { category }),
    })
    if (disposed || state.activeProject?.program.id !== active.program.id) return snapshot
    const projectData = state.projectData
    const mergedOverview = {
      totalCount: refreshedOverview.totalCount,
      categoryCounts: refreshedOverview.categoryCounts ?? categoryCounts,
      raw: refreshedOverview.raw,
    }
    if (projectData !== undefined) patchState({ projectData: { ...projectData, overview: mergedOverview } })
    patchState({ issuePageCache: [] })
    cacheIssuePage(category, currentIssueCacheKey(''), refreshedPage.page, refreshedPage)
    return refreshedPage
  }

  const syncFrameMode = (phase: WorkbenchPhase): void => {
    try {
      if (phase === 'workbench') {
        bridge.selectPanel(OVERVIEW_PANEL_ID)
        bridge.closeRightbar()
      } else {
        bridge.closeRightbar()
        bridge.selectPanel(PANEL_ID)
      }
    } catch {
      // Ignore layout calls before the main panel slot has mounted; onMainMounted syncs again.
    }
  }

  const stopAutoRefresh = (): void => {
    if (refreshTimer !== undefined && typeof window !== 'undefined') {
      window.clearInterval(refreshTimer)
      refreshTimer = undefined
    }
  }

  const stopOAuthPoll = (): void => {
    if (oauthPollTimer !== undefined && typeof window !== 'undefined') {
      window.clearInterval(oauthPollTimer)
      oauthPollTimer = undefined
    }
  }

  const pollOAuthStatus = (): void => {
    stopOAuthPoll()
    if (disposed || typeof window === 'undefined') return
    const expiresAt = Date.now() + 10 * 60_000
    oauthPollTimer = window.setInterval(() => {
      if (disposed) return
      if (Date.now() >= expiresAt) {
        stopOAuthPoll()
        patchState({ error: {
          status: 408,
          code: 'oauth-flow-expired',
          message: '授权流程已超时，请重新尝试。',
          kind: 'network',
        }, busyAction: null, oauthAuthorizationUrl: undefined })
        return
      }
      void bridge.api.getStatus().then(status => {
        if (disposed) return
        if (status.oauthResult === 'failed') {
          stopOAuthPoll()
          patchState({ oauthNotice: 'failed', busyAction: null, oauthAuthorizationUrl: undefined })
          return
        }
        if (!status.connected) return
        stopOAuthPoll()
        patchState({ oauthNotice: 'success', oauthAuthorizationUrl: undefined })
        void bootstrap()
      }).catch(() => undefined)
    }, 1000)
  }

  const startAutoRefresh = (): void => {
    stopAutoRefresh()
    if (disposed || typeof window === 'undefined') return
    refreshTimer = window.setInterval(() => {
      if (disposed || state.phase !== 'workbench' || state.activeProject === undefined) return
      void openProjectData(
        state.activeProject.enterprise,
        state.activeProject.program,
        state.activeProject.binding,
        { page: state.issuesPageNumber, mode: 'open' },
      )
    }, AUTO_REFRESH_INTERVAL_MS)
  }

  const patchState = (updater: Partial<WorkbenchSnapshot> | ((prev: WorkbenchSnapshot) => WorkbenchSnapshot)): void => {
    if (disposed) return
    const prevPhase = state.phase
    state = typeof updater === 'function' ? updater(state) : { ...state, ...updater }
    if (state.phase !== prevPhase) {
      syncFrameMode(state.phase)
      if (state.phase === 'workbench') startAutoRefresh()
      else stopAutoRefresh()
    }
    for (const listener of [...listeners]) listener()
  }

  const updatePersisted = (updater: (prev: PersistedWorkbenchState) => PersistedWorkbenchState): void => {
    const next = updater(state.persisted)
    savePersistedState(next)
    patchState({ persisted: next })
  }

  const loadEnterprisesList = async (): Promise<void> => {
    patchState({
      busyAction: 'enterprises',
      error: undefined,
      ...(state.phase === 'recovery-error' ? { recoveryError: undefined } : {}),
    })
    try {
      const enterprises = await bridge.api.listEnterprises()
      if (disposed) return
      patchState({ enterprises, phase: 'enterprises', busyAction: null })
    } catch (err) {
      if (disposed) return
      const failure = toWorkbenchFailure(err)
      patchState({
        error: failure,
        ...(state.phase === 'recovery-error' ? { recoveryError: failure } : {}),
        busyAction: null,
        ...(failure.kind === 'unauthorized' ? { phase: 'oauth' } : {}),
      })
    }
  }

  const loadProgramsList = async (enterprise: EnterpriseSummary, search?: string): Promise<void> => {
    patchState({
      busyAction: 'programs',
      error: undefined,
      ...(state.phase === 'recovery-error' ? { recoveryError: undefined } : {}),
    })
    try {
      const programs = await bridge.api.listPrograms(enterprise.id, {
        page: 1,
        perPage: 50,
        ...(search !== undefined ? { search } : {}),
      })
      if (disposed) return
      patchState({ programs, phase: 'programs', busyAction: null })
    } catch (err) {
      if (disposed) return
      const failure = toWorkbenchFailure(err)
      if (failure.kind === 'unauthorized') {
        patchState({ error: failure, phase: 'oauth', busyAction: null })
      } else if (failure.kind === 'mcp-token-required') {
        patchState({ error: failure, mcpReturnTarget: 'programs', phase: 'mcp-token', busyAction: null })
      } else {
        patchState({
          error: failure,
          ...(state.phase === 'recovery-error' ? { recoveryError: failure } : {}),
          busyAction: null,
        })
      }
    }
  }

  let menuChoiceRequest = 0

  const loadMenuChoices = async (kind: 'enterprises' | 'programs' | 'all'): Promise<void> => {
    const request = ++menuChoiceRequest
    const enterprise = state.selectedEnterprise ?? state.activeProject?.enterprise
    const loadEnterprises = kind === 'enterprises' || kind === 'all'
    const loadPrograms = kind === 'programs' || kind === 'all'
    patchState({ menuChoicesLoading: true, menuChoicesError: false })
    const results = await Promise.allSettled([
      loadEnterprises
        ? bridge.api.listEnterprises()
        : Promise.resolve([] as readonly EnterpriseSummary[]),
      loadPrograms && enterprise !== undefined
        ? bridge.api.listPrograms(enterprise.id, { page: 1, perPage: 50 })
        : Promise.resolve([] as readonly ProgramSummary[]),
    ])
    if (disposed) return
    if (request !== menuChoiceRequest) return

    const [enterpriseResult, programResult] = results
    patchState({
      ...(loadEnterprises && enterpriseResult.status === 'fulfilled' ? { enterprises: enterpriseResult.value } : {}),
      ...(loadPrograms && programResult.status === 'fulfilled' ? { programs: programResult.value } : {}),
      menuChoicesLoading: false,
      menuChoicesError: results.some(result => result.status === 'rejected'),
      menuChoiceEnterpriseId: loadPrograms ? enterprise?.id : undefined,
    })
  }

  const ensureWorkspaceSession = async (
    binding: LocalProjectBinding,
    forceStart = false,
    preparedWorkspace?: Awaited<ReturnType<WorkbenchBridge['createWorkspace']>>,
  ): Promise<void> => {
    try {
      const workspace = preparedWorkspace ?? await bridge.createWorkspace({ path: binding.localRootPath })
      if (disposed) return
      if (workspace.workspaceId !== binding.workspaceId && state.activeProject !== undefined) {
        const updatedBinding: LocalProjectBinding = {
          ...binding,
          localRootPath: workspace.path || binding.localRootPath,
          workspaceId: workspace.workspaceId,
          updatedAt: new Date().toISOString(),
        }
        updatePersisted(prev => upsertBinding(prev, updatedBinding))
        patchState(prev => prev.activeProject ? { ...prev, activeProject: { ...prev.activeProject, binding: updatedBinding } } : prev)
      }
      if (forceStart) {
        bridge.startSession(workspace.workspaceId)
      }
    } catch {
      // Workspace controller may still be connecting during early boot; explicit session launch retries cleanly.
    }
  }

  const openProjectData = async (
    enterprise: EnterpriseSummary,
    program: ProgramSummary,
    binding: LocalProjectBinding,
    options: {
      readonly page?: number
      readonly mode?: 'recover' | 'open'
      readonly initWorkspace?: boolean
      readonly workspace?: Awaited<ReturnType<WorkbenchBridge['createWorkspace']>>
      readonly issueRevision?: number
    } = {},
  ): Promise<void> => {
    const page = options.page ?? 1
    const mode = options.mode ?? 'open'
    const issueRevision = options.issueRevision ?? issueQueryRevision
    if (mode === 'recover') {
      patchState({ phase: 'recovering', recoveryError: undefined, error: undefined })
    } else {
      patchState({ busyAction: 'load-project', error: undefined })
    }

    try {
      const [proj, issues] = await Promise.all([
        bridge.api.loadProject(enterprise.id, program.id),
        bridge.api.listIssues(enterprise.id, program.id, {
          page,
          perPage: DEFAULT_ISSUES_PER_PAGE,
          search: state.issueQuery,
          ...(state.categoryFilter === 'all' ? {} : { category: state.categoryFilter }),
          ...(state.assigneeFilter ? { assigneeId: state.assigneeFilter } : {}),
          ...(state.stateFilter ? { stateIds: state.stateFilter } : {}),
        }),
      ])
      if (disposed || issueRevision !== issueQueryRevision) return
      const bindings = await bridge.api.listWorkItemSessions(enterprise.id, program.id)
      if (disposed || issueRevision !== issueQueryRevision) return

      const normalizedEnterprise: EnterpriseSummary = { id: enterprise.id, name: enterprise.name }
      const resolvedProgram = proj.program
      const recent: RecentProjectRef = {
        enterpriseId: normalizedEnterprise.id,
        enterpriseName: normalizedEnterprise.name,
        programId: resolvedProgram.id,
        programName: resolvedProgram.name,
      }
      const selectedWorkItemId = state.selectedWorkItemId !== undefined
        && issues.issues.some(item => item.id === state.selectedWorkItemId)
        ? state.selectedWorkItemId
        : undefined

      let activeBinding = binding
      let workspace = options.workspace
      if (options.initWorkspace && workspace === undefined) {
        try {
          workspace = await bridge.createWorkspace({ path: binding.localRootPath })
          if (disposed) return
        } catch (workspaceError) {
          if (disposed) return
          const failure = toWorkbenchFailure(workspaceError)
          if (isInvalidWorkspacePath(workspaceError)) {
            patchState({
              selectedEnterprise: normalizedEnterprise,
              pendingProgram: resolvedProgram,
              phase: 'bind-directory',
              recoveryError: undefined,
              error: failure,
              busyAction: null,
            })
          } else if (mode === 'recover') {
            patchState({ recoveryError: failure, phase: 'recovery-error', busyAction: null })
          } else {
            patchState({ error: failure, busyAction: null })
          }
          return
        }
      }

      if (workspace !== undefined && workspace.workspaceId !== binding.workspaceId) {
        activeBinding = {
          ...binding,
          localRootPath: workspace.path || binding.localRootPath,
          workspaceId: workspace.workspaceId,
          updatedAt: new Date().toISOString(),
        }
        updatePersisted(prev => upsertBinding(prev, activeBinding))
      }
      const readyPersisted = { ...state.persisted, recentProject: recent }
      savePersistedState(readyPersisted)

      patchState({
        persisted: readyPersisted,
        selectedEnterprise: normalizedEnterprise,
        activeProject: { enterprise: normalizedEnterprise, program: resolvedProgram, binding: activeBinding },
        projectData: proj,
        issuePage: issues,
        issuePageCache: [{
          enterpriseId: normalizedEnterprise.id,
          programId: resolvedProgram.id,
          category: state.categoryFilter,
          search: currentIssueCacheKey(state.issueQuery.trim()),
          page,
          snapshot: issues,
        }],
        issuesPageNumber: page,
        selectedWorkItemId,
        workItemSessions: bindings.bindings.reduce<Record<string, SessionId[]>>((all, binding) => {
          const key = String(binding.workItemId)
          ;(all[key] ??= []).push(binding.sessionId as SessionId)
          return all
        }, {}),
        workItemSessionSummaries: bindings.bindings.reduce<Record<string, WorkItemSessionSummary>>((all, binding) => {
          if (binding.summary !== undefined) all[String(binding.workItemId)] = binding.summary
          return all
        }, {}),
        phase: 'workbench',
        busyAction: null,
      })

      void loadWorkItemFilterData()

      if (options.initWorkspace && workspace !== undefined) {
        void ensureWorkspaceSession(activeBinding, false, workspace)
      }
    } catch (err) {
      if (disposed) return
      const failure = toWorkbenchFailure(err)
      if (mode === 'recover') {
        patchState({ recoveryError: failure, phase: 'recovery-error', busyAction: null })
      } else if (failure.kind === 'unauthorized') {
        patchState({ error: failure, phase: 'oauth', busyAction: null })
      } else if (failure.kind === 'mcp-token-required') {
        patchState({ error: failure, mcpReturnTarget: 'recover', phase: 'mcp-token', busyAction: null })
      } else {
        patchState({ error: failure, busyAction: null })
      }
    }
  }

  const bootstrap = async (): Promise<void> => {
    const revision = ++bootstrapRevision
    patchState({ phase: 'booting', error: undefined, recoveryError: undefined })
    syncFrameMode('booting')
    try {
      const status = await bridge.api.getStatus()
      if (disposed || revision !== bootstrapRevision) return
      patchState({
        user: status.user,
        mcpTokenConfigured: status.mcpTokenConfigured,
        oauthClientIdHint: status.oauthClientId ?? undefined,
        oauthSecretConfigured: Boolean(status.oauthSecretConfigured),
        desktopHost: Boolean(status.desktop),
        oauthRedirectUri: status.oauthRedirectUri,
      })

      if (!status.connected) {
        patchState({ phase: 'oauth' })
        return
      }

      const recent = state.persisted.recentProject
      if (recent !== undefined) {
        const enterprise: EnterpriseSummary = { id: recent.enterpriseId, name: recent.enterpriseName }
        const program: ProgramSummary = { id: recent.programId, name: recent.programName, raw: {} }
        patchState({ selectedEnterprise: enterprise, pendingProgram: program })

        if (!status.mcpTokenConfigured) {
          patchState({ mcpReturnTarget: 'recover', phase: 'mcp-token' })
          return
        }

        const binding = readBinding(state.persisted, recent.enterpriseId, recent.programId)
        if (binding === undefined) {
          patchState({ phase: 'bind-directory' })
          return
        }

        await openProjectData(enterprise, program, binding, { mode: 'recover', initWorkspace: true })
        return
      }

      await loadEnterprisesList()
    } catch (err) {
      if (disposed || revision !== bootstrapRevision) return
      const failure = toWorkbenchFailure(err)
      if (state.persisted.recentProject !== undefined) {
        patchState({ recoveryError: failure, phase: 'recovery-error' })
      } else {
        patchState({ error: failure, phase: 'oauth' })
      }
    }
  }

  const startOAuth = async (clientId: string, clientSecret: string): Promise<void> => {
    const trimmedId = clientId.trim()
    if ((!trimmedId && !state.oauthClientIdHint) || (!clientSecret && !state.oauthSecretConfigured)) {
      patchState({
        error: {
          status: 400,
          code: 'invalid-oauth-client',
          message: '请填写完整的 OAuth Client ID 和 Client Secret。',
          kind: 'invalid-input',
        },
      })
      return
    }
    patchState({ busyAction: 'oauth-start', error: undefined, oauthNotice: undefined, oauthAuthorizationUrl: undefined })
    try {
      const result = await bridge.api.startOAuth({ clientId: trimmedId, clientSecret })
      if (disposed) return
      if (result.desktop) {
        patchState({ oauthAuthorizationUrl: result.authorizationUrl })
      }
      if (bridge.navigateExternal) bridge.navigateExternal(result.authorizationUrl)
      else window.location.assign(result.authorizationUrl)
      if (result.desktop) pollOAuthStatus()
    } catch (err) {
      if (disposed) return
      patchState({ error: toWorkbenchFailure(err), busyAction: null })
    }
  }

  const reopenOAuthAuthorization = (): void => {
    const authorizationUrl = state.oauthAuthorizationUrl
    if (authorizationUrl === undefined) return
    if (bridge.navigateExternal) bridge.navigateExternal(authorizationUrl)
    else window.location.assign(authorizationUrl)
  }

  const logout = async (): Promise<void> => {
    patchState({ busyAction: 'logout', error: undefined })
    try {
      await bridge.api.logout()
    } catch {
      // Clear local session state even if server already expired.
    } finally {
      if (!disposed) {
        patchState({
          user: null,
          activeProject: undefined,
          projectData: undefined,
          issuePage: undefined,
          selectedWorkItemId: undefined,
          phase: 'oauth',
          busyAction: null,
        })
      }
    }
  }

  const chooseEnterprise = async (enterprise: EnterpriseSummary): Promise<void> => {
    patchState({ selectedEnterprise: enterprise, pendingProgram: undefined })
    if (!state.mcpTokenConfigured) {
      patchState({ mcpReturnTarget: 'programs', phase: 'mcp-token' })
      return
    }
    await loadProgramsList(enterprise)
  }

  const saveMcpToken = async (token: string): Promise<boolean> => {
    const trimmed = token.trim()
    if (!trimmed) {
      patchState({
        error: {
          status: 400,
          code: 'invalid-mcp-token',
          message: '请粘贴有效的 Gitee 企业 MCP 令牌。',
          kind: 'invalid-input',
        },
      })
      return false
    }
    patchState({ busyAction: 'save-mcp', error: undefined })
    try {
      const result = await bridge.api.saveMcpToken(trimmed)
      if (disposed) return false
      patchState({ mcpTokenConfigured: result.configured })

      if (state.activeProject !== undefined) {
        patchState({ busyAction: null })
        await openProjectData(
          state.activeProject.enterprise,
          state.activeProject.program,
          state.activeProject.binding,
          { page: 1, mode: 'open' },
        )
        return true
      }

      const recent = state.persisted.recentProject
      if (state.mcpReturnTarget === 'recover' && recent !== undefined) {
        const enterprise: EnterpriseSummary = { id: recent.enterpriseId, name: recent.enterpriseName }
        const program: ProgramSummary = { id: recent.programId, name: recent.programName, raw: {} }
        const binding = readBinding(state.persisted, enterprise.id, program.id)
        patchState({ selectedEnterprise: enterprise, pendingProgram: program })
        if (binding === undefined) {
          patchState({ phase: 'bind-directory', busyAction: null })
        } else {
          await openProjectData(enterprise, program, binding, { mode: 'recover', initWorkspace: true })
        }
        return true
      }

      if (state.selectedEnterprise !== undefined) {
        await loadProgramsList(state.selectedEnterprise)
      } else {
        await loadEnterprisesList()
      }
      return true
    } catch (err) {
      if (disposed) return false
      patchState({ error: toWorkbenchFailure(err), busyAction: null })
      return false
    }
  }

  const deleteMcpToken = async (): Promise<void> => {
    patchState({ busyAction: 'delete-mcp', error: undefined })
    try {
      const result = await bridge.api.deleteMcpToken()
      if (disposed) return
      patchState({ mcpTokenConfigured: result.configured, busyAction: null })
    } catch (err) {
      if (disposed) return
      patchState({ error: toWorkbenchFailure(err), busyAction: null })
    }
  }

  const chooseProgram = async (program: ProgramSummary): Promise<void> => {
    const enterprise = state.selectedEnterprise
    if (enterprise === undefined) return
    patchState({ pendingProgram: program })
    const existingBinding = readBinding(state.persisted, enterprise.id, program.id)
    if (existingBinding !== undefined) {
      try {
        const workspace = await bridge.createWorkspace({ path: existingBinding.localRootPath })
        if (disposed) return
        await openProjectData(enterprise, program, existingBinding, { mode: 'open', initWorkspace: true, workspace })
      } catch (err) {
        if (disposed) return
        if (isInvalidWorkspacePath(err)) {
          patchState({ phase: 'bind-directory', error: toWorkbenchFailure(err), recoveryError: undefined })
        } else {
          patchState({ phase: 'programs', error: toWorkbenchFailure(err) })
        }
      }
      return
    }
    patchState({ phase: 'bind-directory' })
  }

  const bindDirectory = async (rawPath: string): Promise<void> => {
    const enterprise = state.selectedEnterprise ?? state.activeProject?.enterprise
    const program = state.pendingProgram ?? state.activeProject?.program
    if (enterprise === undefined || program === undefined) return

    const path = rawPath.trim()
    if (!isAbsolutePath(path)) {
      patchState({
        error: {
          status: 400,
          code: 'invalid-directory-path',
          message: '请选择或输入有效的本机绝对目录路径（如 /Users/you/workspace/platform）。',
          kind: 'invalid-input',
        },
      })
      return
    }

    patchState({ busyAction: 'bind-directory', error: undefined })
    try {
      const workspace = await bridge.createWorkspace({ path })
      if (disposed) return
      const binding: LocalProjectBinding = {
        enterpriseId: enterprise.id,
        programId: program.id,
        localRootPath: workspace.path || path,
        workspaceId: workspace.workspaceId,
        updatedAt: new Date().toISOString(),
      }
      updatePersisted(prev => upsertBinding(prev, binding))
      await openProjectData(enterprise, program, binding, { mode: 'open', initWorkspace: true, workspace })
    } catch (err) {
      if (disposed) return
      patchState({ error: toWorkbenchFailure(err), busyAction: null })
    }
  }

  const refreshActiveProject = async (): Promise<void> => {
    if (state.activeProject === undefined) return
    const revision = issueQueryRevision
    await openProjectData(
      state.activeProject.enterprise,
      state.activeProject.program,
      state.activeProject.binding,
      { page: 1, mode: 'open', issueRevision: revision },
    )
  }

  const searchIssues = async (search: string): Promise<void> => {
    const active = state.activeProject
    const revision = issueQueryRevision
    if (active === undefined) return
    const normalizedSearch = search.trim()
    const cacheKey = currentIssueCacheKey(normalizedSearch)
    const cached = cachedIssuePage(state.categoryFilter, cacheKey, 1)
    if (cached !== undefined) {
      patchState({
        issuePage: cached,
        issuesPageNumber: 1,
        selectedWorkItemId: undefined,
        busyAction: null,
        error: undefined,
      })
      return
    }
    patchState({ busyAction: 'issues-search', error: undefined })
    try {
      let pageData = await bridge.api.listIssues(
        active.enterprise.id,
        active.program.id,
        {
          page: 1,
          perPage: DEFAULT_ISSUES_PER_PAGE,
          search: normalizedSearch,
          ...(state.categoryFilter === 'all' ? {} : { category: state.categoryFilter }),
          ...(state.assigneeFilter ? { assigneeId: state.assigneeFilter } : {}),
          ...(state.stateFilter ? { stateIds: state.stateFilter } : {}),
        },
      )
      if (disposed || revision !== issueQueryRevision || state.activeProject?.program.id !== active.program.id) return
      pageData = await refreshOverviewIfCountsDrift(pageData, normalizedSearch, state.categoryFilter)
      if (disposed || revision !== issueQueryRevision || state.activeProject?.program.id !== active.program.id) return
      cacheIssuePage(state.categoryFilter, cacheKey, 1, pageData)
      patchState({
        issuePage: pageData,
        issuesPageNumber: 1,
        selectedWorkItemId: undefined,
        busyAction: null,
      })
    } catch (err) {
      if (disposed || revision !== issueQueryRevision) return
      patchState({ error: toWorkbenchFailure(err), busyAction: null })
    }
  }

  const loadMoreIssues = async (): Promise<void> => {
    const active = state.activeProject
    const currentPage = state.issuePage
    if (active === undefined || currentPage === undefined || !currentPage.hasMore
      || state.busyAction === 'issues-page' || state.busyAction === 'issues-search') return
    const revision = issueQueryRevision
    const nextPage = state.issuesPageNumber + 1
    const search = state.issueQuery.trim()
    const cacheKey = currentIssueCacheKey(search)
    const cached = cachedIssuePage(state.categoryFilter, cacheKey, nextPage)
    if (cached !== undefined) {
      const existing = state.issuePage?.issues ?? []
      const knownIds = new Set(existing.map(issue => issue.id))
      patchState({
        issuePage: { ...cached, issues: [...existing, ...cached.issues.filter(issue => !knownIds.has(issue.id))] },
        issuesPageNumber: nextPage,
      })
      return
    }
    patchState({ busyAction: 'issues-page', error: undefined })
    try {
      let pageData = await bridge.api.listIssues(
        active.enterprise.id,
        active.program.id,
        {
          page: nextPage,
          perPage: DEFAULT_ISSUES_PER_PAGE,
          search,
          ...(state.categoryFilter === 'all' ? {} : { category: state.categoryFilter }),
          ...(state.assigneeFilter ? { assigneeId: state.assigneeFilter } : {}),
          ...(state.stateFilter ? { stateIds: state.stateFilter } : {}),
        },
      )
      if (disposed || revision !== issueQueryRevision || state.activeProject?.program.id !== active.program.id) return
      pageData = await refreshOverviewIfCountsDrift(pageData, search, state.categoryFilter)
      if (disposed || revision !== issueQueryRevision || state.activeProject?.program.id !== active.program.id) return
      cacheIssuePage(state.categoryFilter, cacheKey, nextPage, pageData)
      const existing = state.issuePage?.issues ?? []
      const knownIds = new Set(existing.map(issue => issue.id))
      patchState({
        issuePage: {
          ...pageData,
          issues: [...existing, ...pageData.issues.filter(issue => !knownIds.has(issue.id))],
        },
        issuesPageNumber: nextPage,
        busyAction: null,
      })
    } catch (err) {
      if (disposed || revision !== issueQueryRevision) return
      patchState({ error: toWorkbenchFailure(err), busyAction: null })
    }
  }

  const openExistingSession = (sessionId: SessionId): void => {
    bridge.openSession(sessionId)
    bridge.selectPanel(null)
  }

  const createWorkItemSession = async (workItemId: number | string): Promise<SessionId> => {
    const active = state.activeProject
    if (active === undefined) throw new Error('尚未选择 Gitee 项目。')
    const workspace = await bridge.createWorkspace({ path: active.binding.localRootPath })
    const binding = {
      ...active.binding,
      localRootPath: workspace.path || active.binding.localRootPath,
      workspaceId: workspace.workspaceId,
      updatedAt: new Date().toISOString(),
    }
    updatePersisted(previous => upsertBinding(previous, binding))
    patchState(previous => previous.activeProject === undefined ? previous : {
      ...previous,
      activeProject: { ...previous.activeProject, binding },
    })
    const item = state.issuePage?.issues.find(issue => String(issue.id) === String(workItemId))
    const context = item === undefined ? '' : buildWorkItemPrompt({
      enterpriseName: active.enterprise.name,
      programName: active.program.name,
      localRootPath: binding.localRootPath,
      repositories: state.projectData?.repositories ?? [],
      item,
    })
    const requestedSessionId = `gitee-workitem-${crypto.randomUUID()}` as SessionId
    if (bridge.createSession === undefined || bridge.sendSessionMessage === undefined) {
      throw new Error('当前 DSH 不支持在工作项详情中创建会话。')
    }
    await bridge.createSession(workspace.workspaceId, requestedSessionId)
    const result = await bridge.api.getOrCreateWorkItemSession({
      enterpriseId: active.enterprise.id,
      programId: active.program.id,
      workItemId,
      sessionId: requestedSessionId,
      workspaceId: workspace.workspaceId,
      context,
      repositoryPaths: (state.projectData?.repositories ?? [])
        .map(repositoryPathOf)
        .filter((fullPath): fullPath is string => fullPath !== undefined),
      ...(item === undefined ? {} : { summary: toWorkItemSessionSummary(item) }),
    })
    const sessionId = result.sessionId as SessionId
    patchState(previous => ({
      ...previous,
      workItemSessions: {
        ...previous.workItemSessions,
        [String(workItemId)]: [...(previous.workItemSessions[String(workItemId)] ?? []), sessionId],
      },
      ...(item === undefined ? {} : {
        workItemSessionSummaries: {
          ...previous.workItemSessionSummaries,
          [String(workItemId)]: toWorkItemSessionSummary(item),
        },
      }),
    }))
    await bridge.refreshSessions()
    return sessionId
  }

  /** Prepare the Host context before the native composer can send its first prompt. */
  const createWorkItemComposerSession = async (
    workItemId: number | string,
    signal?: AbortSignal,
    forceNewSession = false,
  ): Promise<SessionId> => {
    const active = state.activeProject
    if (active === undefined) throw new Error('尚未选择 Gitee 项目。')
    const item = state.issuePage?.issues.find(issue => String(issue.id) === String(workItemId))
    const repositories = state.projectData?.repositories ?? []
    const workspace = await bridge.createWorkspace({ path: active.binding.localRootPath })
    signal?.throwIfAborted()
    const binding = {
      ...active.binding,
      localRootPath: workspace.path || active.binding.localRootPath,
      workspaceId: workspace.workspaceId,
      updatedAt: new Date().toISOString(),
    }
    updatePersisted(previous => upsertBinding(previous, binding))
    patchState(previous => previous.activeProject === undefined ? previous : {
      ...previous,
      activeProject: { ...previous.activeProject, binding },
    })
    let sessionId: SessionId
    if (forceNewSession && bridge.createSession !== undefined) {
      sessionId = await bridge.createSession(workspace.workspaceId, `gitee-workitem-${crypto.randomUUID()}` as SessionId)
    } else {
      sessionId = await bridge.connectWorkspace(workspace.workspaceId)
    }
    signal?.throwIfAborted()
    const context = item === undefined ? '' : buildWorkItemPrompt({
      enterpriseName: active.enterprise.name,
      programName: active.program.name,
      localRootPath: binding.localRootPath,
      repositories,
      item,
    })
    const draft = {
      enterpriseId: active.enterprise.id,
      programId: active.program.id,
      workItemId,
      sessionId,
      draftId: crypto.randomUUID(),
    }
    const repositoryPaths = repositories
      .map(repositoryPathOf)
      .filter((fullPath): fullPath is string => fullPath !== undefined)
    const composerDraft = { ...draft, repositoryPaths }
    const discardHostDraft = async () => {
      try {
        const { repositoryPaths: _repositoryPaths, ...draftToDiscard } = composerDraft
        await bridge.api.discardWorkItemSessionDraft(draftToDiscard)
      } catch (error) {
        patchState({ error: toWorkbenchFailure(error) })
      }
    }
    let leaseTimer: ReturnType<typeof setInterval> | undefined
    const pending = {
      ...composerDraft,
      context,
      workspaceId: workspace.workspaceId,
      stopDiscard: () => signal?.removeEventListener('abort', discard),
      stopLease: () => {
        if (leaseTimer !== undefined) clearInterval(leaseTimer)
        leaseTimer = undefined
      },
      discard: () => {},
      cleanupHostDraft: discardHostDraft,
      discardRequested: false,
    }
    const discard = () => {
      pending.discardRequested = true
      pending.stopLease()
      if (pendingWorkItemComposerBindings.get(sessionId) === pending) pendingWorkItemComposerBindings.delete(sessionId)
      void discardHostDraft()
    }
    pending.discard = discard
    // A late POST for an abandoned item must never replace the visible draft.
    const prepare = preparingComposer.then(async () => {
      signal?.throwIfAborted()
      await bridge.api.getOrCreateWorkItemSession({
        ...composerDraft,
        context,
        workspaceId: workspace.workspaceId,
        ...(item === undefined ? {} : { summary: toWorkItemSessionSummary(item) }),
        activate: false,
      })
    })
    preparingComposer = prepare.catch(() => {})
    try {
      await prepare
    } catch (error) {
      discard()
      throw error
    }
    if (signal?.aborted || disposed) {
      discard()
      throw new DOMException('工作项草稿已关闭。', 'AbortError')
    }
    pendingWorkItemComposerBindings.set(sessionId, pending)
    signal?.addEventListener('abort', discard, { once: true })
    leaseTimer = setInterval(() => {
      void renewWorkItemComposerSession(sessionId).catch(() => {})
    }, WORK_ITEM_DRAFT_RENEW_INTERVAL_MS)
    return sessionId
  }

  /** Refresh the Host lease while this unactivated composer remains usable. */
  const renewWorkItemComposerSession = async (sessionId: SessionId): Promise<void> => {
    const pending = pendingWorkItemComposerBindings.get(sessionId)
    if (pending === undefined || disposed) return
    try {
      await bridge.api.getOrCreateWorkItemSession({
        enterpriseId: pending.enterpriseId,
        programId: pending.programId,
        workItemId: pending.workItemId,
        sessionId,
        draftId: pending.draftId,
        workspaceId: pending.workspaceId,
        context: pending.context,
        repositoryPaths: [...pending.repositoryPaths],
        activate: false,
      })
    } finally {
      // A renewal already in flight can finish after discard's DELETE. Repeat the
      // idempotent cleanup so a late POST cannot resurrect the discarded draft.
      if (pending.discardRequested) {
        await pending.cleanupHostDraft()
      }
    }
  }

  const bindWorkItemSession = async (workItemId: number | string, sessionId: SessionId): Promise<void> => {
    const active = state.activeProject
    if (active === undefined) throw new Error('尚未选择 Gitee 项目。')
    const workspaceId = active.binding.workspaceId
    const pending = pendingWorkItemComposerBindings.get(sessionId)
    if (pending !== undefined && String(pending.workItemId) !== String(workItemId)) {
      throw new Error('工作项草稿已切换，请重新发送。')
    }
    if (pending === undefined && !workspaceId) throw new Error('当前 DSH Workspace 无效。')
    const item = state.issuePage?.issues.find(issue => String(issue.id) === String(workItemId))
    const context = pending?.context ?? (item === undefined ? '' : buildWorkItemPrompt({
      enterpriseName: active.enterprise.name,
      programName: active.program.name,
      localRootPath: active.binding.localRootPath,
      repositories: state.projectData?.repositories ?? [],
      item,
    }))
    const sessionWorkspaceId = pending?.workspaceId ?? workspaceId
    if (!sessionWorkspaceId) throw new Error('当前 DSH Workspace 无效。')
    await bridge.api.getOrCreateWorkItemSession({
      enterpriseId: pending?.enterpriseId ?? active.enterprise.id,
      programId: pending?.programId ?? active.program.id,
      workItemId,
      sessionId,
      workspaceId: sessionWorkspaceId,
      context,
      repositoryPaths: [...(pending?.repositoryPaths ?? (state.projectData?.repositories ?? [])
        .map(repositoryPathOf)
        .filter((fullPath): fullPath is string => fullPath !== undefined))],
      ...(pending === undefined ? {} : { draftId: pending.draftId }),
      ...(item === undefined ? {} : { summary: toWorkItemSessionSummary(item) }),
      activate: true,
    })
    // Host activation must finish before cleanup can remove the draft.
    pending?.stopDiscard()
    pending?.stopLease()
    if (pendingWorkItemComposerBindings.get(sessionId) === pending) pendingWorkItemComposerBindings.delete(sessionId)
    patchState(previous => ({
      ...previous,
      workItemSessions: {
        ...previous.workItemSessions,
        [String(workItemId)]: [...(previous.workItemSessions[String(workItemId)] ?? []), sessionId],
      },
      ...(item === undefined ? {} : {
        workItemSessionSummaries: {
          ...previous.workItemSessionSummaries,
          [String(workItemId)]: toWorkItemSessionSummary(item),
        },
      }),
    }))
    await bridge.refreshSessions()
  }

  const bindForkedWorkItemSession = (parentSessionId: SessionId, childSessionId: SessionId): Promise<void> => {
    if (boundForkSessions.has(childSessionId)) return Promise.resolve()
    const existingAttempt = pendingForkBindings.get(childSessionId)
    if (existingAttempt !== undefined) return existingAttempt

    const active = state.activeProject
    if (active === undefined || !active.binding.workspaceId) return Promise.resolve()
    const workItemId = Object.entries(state.workItemSessions)
      .find(([, sessionIds]) => sessionIds.includes(parentSessionId))?.[0]
    if (workItemId === undefined || state.workItemSessions[workItemId]?.includes(childSessionId)) {
      boundForkSessions.add(childSessionId)
      return Promise.resolve()
    }

    const item = state.issuePage?.issues.find(issue => String(issue.id) === workItemId)
    const savedSummary = state.workItemSessionSummaries[workItemId]
    const context = item === undefined ? '' : buildWorkItemPrompt({
      enterpriseName: active.enterprise.name,
      programName: active.program.name,
      localRootPath: active.binding.localRootPath,
      repositories: state.projectData?.repositories ?? [],
      item,
    })
    const attempt = bridge.api.getOrCreateWorkItemSession({
      enterpriseId: active.enterprise.id,
      programId: active.program.id,
      workItemId,
      sessionId: childSessionId,
      workspaceId: active.binding.workspaceId,
      context,
      repositoryPaths: (state.projectData?.repositories ?? [])
        .map(repositoryPathOf)
        .filter((fullPath): fullPath is string => fullPath !== undefined),
      ...(item === undefined ? savedSummary === undefined ? {} : { summary: savedSummary } : { summary: toWorkItemSessionSummary(item) }),
      activate: true,
    }).then(() => {
      if (disposed) return
      boundForkSessions.add(childSessionId)
      patchState(previous => ({
        ...previous,
        workItemSessions: {
          ...previous.workItemSessions,
          [workItemId]: [...new Set([...(previous.workItemSessions[workItemId] ?? []), childSessionId])],
        },
        ...(item === undefined || savedSummary !== undefined ? {} : {
          workItemSessionSummaries: { ...previous.workItemSessionSummaries, [workItemId]: toWorkItemSessionSummary(item) },
        }),
      }))
    }).catch((error: unknown) => {
      if (!disposed) patchState({ error: toWorkbenchFailure(error) })
      throw error
    }).finally(() => {
      if (pendingForkBindings.get(childSessionId) === attempt) pendingForkBindings.delete(childSessionId)
    })
    pendingForkBindings.set(childSessionId, attempt)
    return attempt
  }

  const openWorkItemSession = async (workItemId: number | string): Promise<SessionId> => {
    const sessionId = state.workItemSessions[String(workItemId)]?.[0]
    if (sessionId !== undefined) {
      bridge.openSession(sessionId)
      bridge.selectPanel(null)
      return sessionId
    }
    const created = await createWorkItemSession(workItemId)
    bridge.openSession(created)
    bridge.selectPanel(null)
    return created
  }

  const startWorkItemSession = async (workItemId: number | string, text: string): Promise<SessionId> => {
    const sessionId = await createWorkItemSession(workItemId)
    await bridge.sendSessionMessage(sessionId, text)
    return sessionId
  }

  const loadWorkItemDetail = async (workItemId: number | string | undefined): Promise<void> => {
    const revision = ++detailRequestRevision
    const active = state.activeProject
    if (workItemId === undefined || active === undefined) {
      patchState({ workItemDetail: undefined, workItemDetailLoading: false, workItemDetailError: undefined })
      return
    }
    const key = `${active.enterprise.id}:${active.program.id}:${String(workItemId)}`
    const cached = workItemDetailCache.get(key)
    if (cached !== undefined) {
      patchState({ workItemDetail: cached, workItemDetailLoading: false, workItemDetailError: undefined })
      return
    }
    patchState({ workItemDetailLoading: true, workItemDetailError: undefined })
    try {
      let loading = workItemDetailLoads.get(key)
      if (loading === undefined) {
        loading = bridge.api.getWorkItemDetail(active.enterprise.id, workItemId).then(result => {
          const snapshot: WorkItemDetailSnapshot = {
            workItemId,
            detail: {
              ...(typeof result.detail === 'object' && result.detail !== null ? result.detail as Record<string, unknown> : {}),
              children: result.children,
              children_count: result.childrenCount,
            },
            children: result.children,
            childrenCount: result.childrenCount,
            relatedIssues: undefined,
            pullRequests: undefined,
            attachments: undefined,
            notes: undefined,
            operationLogs: undefined,
            loadedSections: [],
            loadingSections: [],
            sectionErrors: {},
          }
          workItemDetailCache.set(key, snapshot)
          return snapshot
        }).finally(() => {
          workItemDetailLoads.delete(key)
        })
        workItemDetailLoads.set(key, loading)
      }
      const snapshot = await loading
      if (disposed || revision !== detailRequestRevision || String(state.selectedWorkItemId) !== String(workItemId)) return
      patchState({
        workItemDetail: snapshot,
        workItemDetailLoading: false,
      })
    } catch (error) {
      if (disposed || revision !== detailRequestRevision) return
      patchState({ workItemDetailLoading: false, workItemDetailError: toWorkbenchFailure(error) })
    }
  }

  /** Read one detail section lazily and reuse its result across tab switches. */
  const loadWorkItemDetailSection = async (section: WorkItemDetailSection, force = false): Promise<void> => {
    const workItemId = state.selectedWorkItemId
    const active = state.activeProject
    if (workItemId === undefined || active === undefined) return
    const key = `${active.enterprise.id}:${active.program.id}:${String(workItemId)}`
    const detail = state.workItemDetail?.workItemId !== undefined
      && String(state.workItemDetail.workItemId) === String(workItemId)
      ? state.workItemDetail
      : workItemDetailCache.get(key)
    if (detail === undefined) {
      const detailRequest = workItemDetailLoads.get(key)
      if (detailRequest !== undefined) {
        try {
          await detailRequest
        } catch {
          return
        }
      } else {
        await loadWorkItemDetail(workItemId)
      }
      if (disposed || String(state.selectedWorkItemId) !== String(workItemId)
        || `${state.activeProject?.enterprise.id ?? ''}:${state.activeProject?.program.id ?? ''}:${String(workItemId)}` !== key) return
      if (state.workItemDetailError !== undefined) return
      return loadWorkItemDetailSection(section, force)
    }
    if (!force && (detail.loadedSections.includes(section) || detail.loadingSections.includes(section))) return
    const sectionKey = `${key}:${section}`
    let snapshot: WorkItemDetailSnapshot = {
      ...detail,
      loadingSections: [...new Set([...detail.loadingSections, section])],
      sectionErrors: { ...detail.sectionErrors, [section]: undefined },
    }
    workItemDetailCache.set(key, snapshot)
    patchState({ workItemDetail: snapshot })
    let loading = workItemDetailSectionLoads.get(sectionKey)
    if (loading === undefined || force) {
      const version = (workItemDetailSectionVersions.get(sectionKey) ?? 0) + 1
      workItemDetailSectionVersions.set(sectionKey, version)
      loading = bridge.api.getWorkItemDetailSection(active.enterprise.id, workItemId, section)
        .then(data => ({ data, version }))
      workItemDetailSectionLoads.set(sectionKey, loading)
    }
    try {
      const result = await loading
      const data = result.data
      if (workItemDetailSectionVersions.get(sectionKey) !== result.version) return
      snapshot = {
        ...(workItemDetailCache.get(key) ?? snapshot),
        ...detailSectionValue(section, data),
        loadedSections: [...new Set([...(workItemDetailCache.get(key)?.loadedSections ?? []), section])],
        loadingSections: (workItemDetailCache.get(key)?.loadingSections ?? []).filter(item => item !== section),
        sectionErrors: { ...workItemDetailCache.get(key)?.sectionErrors, [section]: undefined },
      }
      workItemDetailCache.set(key, snapshot)
      if (String(state.selectedWorkItemId) === String(workItemId)) patchState({ workItemDetail: snapshot })
    } catch (error) {
      if (loading !== undefined && workItemDetailSectionLoads.get(sectionKey) !== loading) return
      const failure = toWorkbenchFailure(error)
      snapshot = {
        ...(workItemDetailCache.get(key) ?? snapshot),
        loadingSections: (workItemDetailCache.get(key)?.loadingSections ?? []).filter(item => item !== section),
        sectionErrors: { ...workItemDetailCache.get(key)?.sectionErrors, [section]: failure },
      }
      workItemDetailCache.set(key, snapshot)
      if (String(state.selectedWorkItemId) === String(workItemId)) patchState({ workItemDetail: snapshot })
    } finally {
      if (workItemDetailSectionLoads.get(sectionKey) === loading) workItemDetailSectionLoads.delete(sectionKey)
    }
  }

  const goToDirectoryRebind = (): void => {
    if (state.activeProject !== undefined) {
      patchState({
        selectedEnterprise: state.activeProject.enterprise,
        pendingProgram: state.activeProject.program,
        error: undefined,
        phase: 'bind-directory',
      })
    } else {
      patchState({ error: undefined, phase: 'bind-directory' })
    }
  }

  const goToPrograms = async (): Promise<void> => {
    if (state.selectedEnterprise !== undefined) {
      await loadProgramsList(state.selectedEnterprise)
    } else {
      await loadEnterprisesList()
    }
  }

  const goToEnterprises = async (): Promise<void> => {
    await loadEnterprisesList()
  }

  const goToMcpStep = (returnTo: 'programs' | 'recover' = 'programs'): void => {
    patchState({ mcpReturnTarget: returnTo, error: undefined, phase: 'mcp-token' })
  }

  return {
    getSnapshot: () => state,
    getSshKey: () => bridge.api.getSshKey(),
    generateSshKey: () => bridge.api.generateSshKey(),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    onMainMounted: () => {
      if (initialPanelSyncComplete) return
      initialPanelSyncComplete = true
      syncFrameMode(state.phase)
    },
    dispose: () => {
      disposed = true
      for (const pending of pendingWorkItemComposerBindings.values()) {
        pending.stopLease()
        pending.stopDiscard()
        pending.discard()
      }
      pendingWorkItemComposerBindings.clear()
      settingsOpener = undefined
      stopAutoRefresh()
      stopOAuthPoll()
      listeners.clear()
    },
    /** Connect the native DSH settings section opener while the account launcher is mounted. */
    setSettingsOpener: (opener: ((sectionId?: string) => void) | undefined) => {
      if (disposed) return
      settingsOpener = opener
    },
    /** Open a DSH settings section from a Gitee workbench surface. */
    openSettings: (sectionId?: string) => {
      if (disposed) return
      settingsOpener?.(sectionId)
    },
    bootstrap,
    startOAuth,
    reopenOAuthAuthorization,
    logout,
    chooseEnterprise,
    saveMcpToken,
    deleteMcpToken,
    chooseProgram,
    bindDirectory,
    loadProgramsList,
    loadMenuChoices,
    refreshActiveProject,
    searchIssues,
    loadMoreIssues,
    openExistingSession,
    openWorkItemSession,
    createWorkItemSession,
    createWorkItemComposerSession,
    renewWorkItemComposerSession,
    bindWorkItemSession,
    bindForkedWorkItemSession,
    startWorkItemSession,
    loadWorkItemDetail,
    loadWorkItemDetailSection,
    goToDirectoryRebind,
    goToPrograms,
    goToEnterprises,
    goToMcpStep,
    setProgramSearch: (programSearch: string) => { patchState({ programSearch }) },
    loadWorkItemFilterData,
    retryWorkItemFilterData,
    setAssigneeFilter: (assigneeFilter: string) => {
      if (assigneeFilter === state.assigneeFilter) return
      issueQueryRevision += 1
      patchState({ assigneeFilter, issuePage: undefined, issuesPageNumber: 0, selectedWorkItemId: undefined, busyAction: null })
      void searchIssues(state.issueQuery)
    },
    setStateFilter: (stateFilter: string) => {
      if (stateFilter === state.stateFilter) return
      issueQueryRevision += 1
      patchState({ stateFilter, issuePage: undefined, issuesPageNumber: 0, selectedWorkItemId: undefined, busyAction: null })
      void searchIssues(state.issueQuery)
    },
    setCategoryFilter: (categoryFilter: WorkItemFilter) => {
      if (categoryFilter === state.categoryFilter) return
      issueQueryRevision += 1
      const search = state.issueQuery.trim()
      const cached = cachedIssuePage(categoryFilter, currentIssueCacheKey(search), 1)
      patchState({
        categoryFilter,
        stateFilter: '',
        issuePage: cached,
        issuesPageNumber: cached === undefined ? 0 : 1,
        selectedWorkItemId: undefined,
        busyAction: null,
        error: undefined,
      })
      if (cached === undefined && state.activeProject !== undefined) void searchIssues(search)
    },
    setIssueQuery: (issueQuery: string) => {
      issueQueryRevision += 1
      const normalizedSearch = issueQuery.trim()
      const cached = cachedIssuePage(state.categoryFilter, currentIssueCacheKey(normalizedSearch), 1)
      patchState({
        issueQuery,
        issuePage: cached,
        issuesPageNumber: cached === undefined ? 0 : 1,
        selectedWorkItemId: undefined,
        busyAction: null,
        error: undefined,
      })
    },
    setSelectedWorkItemId: (selectedWorkItemId: string | number | undefined) => {
      patchState({ selectedWorkItemId, workItemDetail: undefined, workItemDetailError: undefined })
      void loadWorkItemDetail(selectedWorkItemId)
    },
    setError: (error: WorkbenchFailure | undefined) => { patchState({ error }) },
  }
}

export type WorkbenchStore = ReturnType<typeof createWorkbenchStore>

export function useWorkbenchSnapshot(store: WorkbenchStore): WorkbenchSnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}
