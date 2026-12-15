/** Shared reactive workbench store synchronizing sidebar, center conversation/setup, rightbar, and overlays. */
import { useSyncExternalStore } from 'react'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { StartSessionOptions } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { buildWorkItemPrompt } from './normalize.ts'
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
} from './types.ts'

export const OVERVIEW_PANEL_ID = 'gitee-workbench' as MainPanelId
export const REPOSITORIES_PANEL_ID = 'gitee-repositories' as MainPanelId
export const KNOWLEDGE_PANEL_ID = 'gitee-knowledge' as MainPanelId
export const PANEL_ID = OVERVIEW_PANEL_ID
export const AUTO_REFRESH_INTERVAL_MS = 5 * 60_000
export const DEFAULT_ISSUES_PER_PAGE = 20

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
  readonly refreshSessions: () => Promise<void>
  readonly openSession: (sessionId: SessionId) => void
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
  readonly workItemSessions: Readonly<Record<string, SessionId>>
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
    busyAction: null,
    error: undefined,
    recoveryError: undefined,
  }

  const listeners = new Set<() => void>()
  let disposed = false
  let settingsOpener: ((sectionId?: string) => void) | undefined
  let refreshTimer: number | undefined
  let issueQueryRevision = 0
  let initialPanelSyncComplete = false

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

  const refreshOverviewIfCountsDrift = async (
    snapshot: IssuePageSnapshot,
    search: string,
    category: WorkItemFilter,
  ): Promise<IssuePageSnapshot> => {
    if (search || state.projectData?.overview === undefined) return snapshot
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
    cacheIssuePage(category, '', refreshedPage.page, refreshedPage)
    return refreshedPage
  }

  const syncFrameMode = (phase: WorkbenchPhase): void => {
    try {
      if (phase === 'workbench') {
        bridge.selectPanel(OVERVIEW_PANEL_ID)
        bridge.openRightbar(true, false)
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
    patchState({ busyAction: 'enterprises', error: undefined })
    try {
      const enterprises = await bridge.api.listEnterprises()
      if (disposed) return
      patchState({ enterprises, phase: 'enterprises', busyAction: null })
    } catch (err) {
      if (disposed) return
      const failure = toWorkbenchFailure(err)
      patchState({
        error: failure,
        busyAction: null,
        ...(failure.kind === 'unauthorized' ? { phase: 'oauth' } : {}),
      })
    }
  }

  const loadProgramsList = async (enterprise: EnterpriseSummary, search?: string): Promise<void> => {
    patchState({ busyAction: 'programs', error: undefined })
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
        patchState({ error: failure, busyAction: null })
      }
    }
  }

  let menuChoiceRequest = 0

  const loadMenuChoices = async (kind: 'enterprises' | 'programs'): Promise<void> => {
    const request = ++menuChoiceRequest
    const enterprise = state.selectedEnterprise ?? state.activeProject?.enterprise
    patchState({ menuChoicesLoading: true, menuChoicesError: false })
    const results = await Promise.allSettled([
      kind === 'enterprises'
        ? bridge.api.listEnterprises()
        : Promise.resolve([] as readonly EnterpriseSummary[]),
      kind === 'programs' && enterprise !== undefined
        ? bridge.api.listPrograms(enterprise.id, { page: 1, perPage: 50 })
        : Promise.resolve([] as readonly ProgramSummary[]),
    ])
    if (disposed) return
    if (request !== menuChoiceRequest) return

    const [enterpriseResult, programResult] = results
    patchState({
      ...(kind === 'enterprises' && enterpriseResult.status === 'fulfilled' ? { enterprises: enterpriseResult.value } : {}),
      ...(kind === 'programs' && programResult.status === 'fulfilled' ? { programs: programResult.value } : {}),
      menuChoicesLoading: false,
      menuChoicesError: results.some(result => result.status === 'rejected'),
      menuChoiceEnterpriseId: kind === 'programs' ? enterprise?.id : undefined,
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
          search: state.issueQuery.trim(),
          page,
          snapshot: issues,
        }],
        issuesPageNumber: page,
        selectedWorkItemId,
        workItemSessions: Object.fromEntries(bindings.bindings.map(binding => [String(binding.workItemId), binding.sessionId as SessionId])),
        phase: 'workbench',
        busyAction: null,
      })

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
    patchState({ phase: 'booting', error: undefined, recoveryError: undefined })
    syncFrameMode('booting')
    try {
      const status = await bridge.api.getStatus()
      if (disposed) return
      patchState({
        user: status.user,
        mcpTokenConfigured: status.mcpTokenConfigured,
        oauthClientIdHint: status.oauthClientId ?? undefined,
        oauthSecretConfigured: Boolean(status.oauthSecretConfigured),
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
      if (disposed) return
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
    if (!trimmedId || (!clientSecret && !state.oauthSecretConfigured)) {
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
    patchState({ busyAction: 'oauth-start', error: undefined, oauthNotice: undefined })
    try {
      updatePersisted(prev => ({ ...prev, oauthClientId: trimmedId }))
      const result = await bridge.api.startOAuth({ clientId: trimmedId, clientSecret })
      if (disposed) return
      if (bridge.navigateExternal) bridge.navigateExternal(result.authorizationUrl)
      else window.location.assign(result.authorizationUrl)
    } catch (err) {
      if (disposed) return
      patchState({ error: toWorkbenchFailure(err), busyAction: null })
    }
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
    const cached = cachedIssuePage(state.categoryFilter, normalizedSearch, 1)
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
        },
      )
      if (disposed || revision !== issueQueryRevision || state.activeProject?.program.id !== active.program.id) return
      pageData = await refreshOverviewIfCountsDrift(pageData, normalizedSearch, state.categoryFilter)
      if (disposed || revision !== issueQueryRevision || state.activeProject?.program.id !== active.program.id) return
      cacheIssuePage(state.categoryFilter, normalizedSearch, 1, pageData)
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
    const cached = cachedIssuePage(state.categoryFilter, search, nextPage)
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
        },
      )
      if (disposed || revision !== issueQueryRevision || state.activeProject?.program.id !== active.program.id) return
      pageData = await refreshOverviewIfCountsDrift(pageData, search, state.categoryFilter)
      if (disposed || revision !== issueQueryRevision || state.activeProject?.program.id !== active.program.id) return
      cacheIssuePage(state.categoryFilter, search, nextPage, pageData)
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
    bridge.openRightbar(true, false)
  }

  const openWorkItemSession = async (workItemId: number | string): Promise<SessionId> => {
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
    const result = await bridge.api.getOrCreateWorkItemSession({
      enterpriseId: active.enterprise.id,
      programId: active.program.id,
      workItemId,
      workspaceId: workspace.workspaceId,
      context,
    })
    const sessionId = result.sessionId as SessionId
    patchState(previous => ({
      ...previous,
      workItemSessions: { ...previous.workItemSessions, [String(workItemId)]: sessionId },
    }))
    await bridge.refreshSessions()
    bridge.openSession(sessionId)
    bridge.selectPanel(null)
    bridge.openRightbar(true, false)
    return sessionId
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
      settingsOpener = undefined
      stopAutoRefresh()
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
    goToDirectoryRebind,
    goToPrograms,
    goToEnterprises,
    goToMcpStep,
    setProgramSearch: (programSearch: string) => { patchState({ programSearch }) },
    setCategoryFilter: (categoryFilter: WorkItemFilter) => {
      if (categoryFilter === state.categoryFilter) return
      issueQueryRevision += 1
      const search = state.issueQuery.trim()
      const cached = cachedIssuePage(categoryFilter, search, 1)
      patchState({
        categoryFilter,
        issuePage: cached,
        issuesPageNumber: cached === undefined ? 0 : 1,
        selectedWorkItemId: undefined,
        busyAction: null,
        error: undefined,
      })
    },
    setIssueQuery: (issueQuery: string) => {
      issueQueryRevision += 1
      const normalizedSearch = issueQuery.trim()
      const cached = cachedIssuePage(state.categoryFilter, normalizedSearch, 1)
      patchState({
        issueQuery,
        issuePage: cached,
        issuesPageNumber: cached === undefined ? 0 : 1,
        selectedWorkItemId: undefined,
        busyAction: null,
        error: undefined,
      })
    },
    setSelectedWorkItemId: (selectedWorkItemId: string | number | undefined) => { patchState({ selectedWorkItemId }) },
    setError: (error: WorkbenchFailure | undefined) => { patchState({ error }) },
  }
}

export type WorkbenchStore = ReturnType<typeof createWorkbenchStore>

export function useWorkbenchSnapshot(store: WorkbenchStore): WorkbenchSnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}
