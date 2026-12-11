/** Shared reactive workbench store synchronizing sidebar, center conversation/setup, rightbar, and overlays. */
import { useSyncExternalStore } from 'react'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { StartSessionOptions } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { toWorkbenchFailure, type WorkbenchApiClient } from './api.ts'
import type { SettingsSectionsSource } from './GiteeSettingsModal.tsx'
import { buildWorkItemPrompt } from './normalize.ts'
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
  LocalProjectBinding,
  ProgramSummary,
  ProjectDataSnapshot,
  RecentProjectRef,
  WorkbenchFailure,
  WorkbenchUser,
  WorkItemCategory,
  WorkItemSummary,
} from './types.ts'

export const OVERVIEW_PANEL_ID = 'gitee-workbench' as MainPanelId
export const REPOSITORIES_PANEL_ID = 'gitee-repositories' as MainPanelId
export const KNOWLEDGE_PANEL_ID = 'gitee-knowledge' as MainPanelId
export const PANEL_ID = OVERVIEW_PANEL_ID
export const AUTO_REFRESH_INTERVAL_MS = 5 * 60_000
export const DEFAULT_ISSUES_PER_PAGE = 50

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
  readonly startSession: (workspaceId: WorkspaceId, options?: StartSessionOptions) => void
  readonly openSession: (sessionId: SessionId) => void
  readonly selectPanel: (panelId: MainPanelId | null) => void
  readonly openRightbar: (track: boolean, fullscreen: boolean) => void
  readonly closeRightbar: () => void
  readonly toggleSidebar: () => void
  readonly settingsSections?: SettingsSectionsSource | undefined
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
  readonly issuesPageNumber: number
  readonly categoryFilter: WorkItemFilter
  readonly issueQuery: string
  readonly selectedWorkItemId: string | number | undefined
  readonly busyAction: string | null
  readonly error: WorkbenchFailure | undefined
  readonly recoveryError: WorkbenchFailure | undefined
  readonly tokenModalOpen: boolean
  readonly settingsModalOpen: boolean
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
    issuesPageNumber: 1,
    categoryFilter: 'all',
    issueQuery: '',
    selectedWorkItemId: undefined,
    busyAction: null,
    error: undefined,
    recoveryError: undefined,
    tokenModalOpen: false,
    settingsModalOpen: false,
  }

  const listeners = new Set<() => void>()
  let disposed = false
  let refreshTimer: number | undefined
  let issueQueryRevision = 0
  let initialPanelSyncComplete = false

  const syncFrameMode = (phase: WorkbenchPhase): void => {
    try {
      if (phase === 'workbench') {
        bridge.selectPanel(null)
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
        { page: state.issuesPageNumber, refresh: true, mode: 'open' },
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
      readonly refresh?: boolean
      readonly mode?: 'recover' | 'open'
      readonly initWorkspace?: boolean
      readonly workspace?: Awaited<ReturnType<WorkbenchBridge['createWorkspace']>>
    } = {},
  ): Promise<void> => {
    const page = options.page ?? 1
    const refresh = options.refresh ?? false
    const mode = options.mode ?? 'open'
    if (mode === 'recover') {
      patchState({ phase: 'recovering', recoveryError: undefined, error: undefined })
    } else {
      patchState({ busyAction: refresh ? 'refresh' : 'load-project', error: undefined })
    }

    try {
      const [proj, issues] = await Promise.all([
        bridge.api.loadProject(enterprise.id, program.id, { refresh }),
        bridge.api.listIssues(enterprise.id, program.id, {
          page,
          perPage: DEFAULT_ISSUES_PER_PAGE,
          refresh,
          search: state.issueQuery,
        }),
      ])
      if (disposed) return

      const normalizedEnterprise: EnterpriseSummary = { id: enterprise.id, name: enterprise.name }
      const resolvedProgram = proj.program
      const recent: RecentProjectRef = {
        enterpriseId: normalizedEnterprise.id,
        enterpriseName: normalizedEnterprise.name,
        programId: resolvedProgram.id,
        programName: resolvedProgram.name,
      }
      const selectedWorkItemId =
        state.selectedWorkItemId !== undefined && issues.issues.some(item => item.id === state.selectedWorkItemId)
          ? state.selectedWorkItemId
          : issues.issues[0]?.id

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
        issuesPageNumber: page,
        selectedWorkItemId,
        phase: 'workbench',
        busyAction: null,
      })

      if (options.initWorkspace && workspace !== undefined) {
        void ensureWorkspaceSession(activeBinding, true, workspace)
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
          tokenModalOpen: false,
          settingsModalOpen: false,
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

  const saveMcpToken = async (token: string, options: { readonly modal?: boolean } = {}): Promise<boolean> => {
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

      if (options.modal) {
        patchState({ tokenModalOpen: false, busyAction: null })
        if (state.activeProject !== undefined) {
          await openProjectData(
            state.activeProject.enterprise,
            state.activeProject.program,
            state.activeProject.binding,
            { page: 1, refresh: true, mode: 'open' },
          )
        }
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
      patchState({ mcpTokenConfigured: result.configured, tokenModalOpen: false, busyAction: null })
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
    await openProjectData(
      state.activeProject.enterprise,
      state.activeProject.program,
      state.activeProject.binding,
      { page: 1, refresh: true, mode: 'open' },
    )
  }

  const searchIssues = async (search: string): Promise<void> => {
    const active = state.activeProject
    const revision = issueQueryRevision
    if (active === undefined) return
    patchState({ busyAction: 'issues-search', error: undefined })
    try {
      const pageData = await bridge.api.listIssues(
        active.enterprise.id,
        active.program.id,
        { page: 1, perPage: DEFAULT_ISSUES_PER_PAGE, search },
      )
      if (disposed || revision !== issueQueryRevision || state.activeProject?.program.id !== active.program.id) return
      patchState({
        issuePage: pageData,
        issuesPageNumber: 1,
        selectedWorkItemId: pageData.issues[0]?.id,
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
    patchState({ busyAction: 'issues-page', error: undefined })
    try {
      const pageData = await bridge.api.listIssues(
        active.enterprise.id,
        active.program.id,
        { page: nextPage, perPage: DEFAULT_ISSUES_PER_PAGE, search: state.issueQuery },
      )
      if (disposed || revision !== issueQueryRevision || state.activeProject?.program.id !== active.program.id) return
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

  const launchWorkItemSession = async (item?: WorkItemSummary): Promise<void> => {
    const active = state.activeProject
    if (active === undefined) return
    patchState({ busyAction: 'launch-session', error: undefined })
    try {
      const workspace = await bridge.createWorkspace({ path: active.binding.localRootPath })
      if (disposed) return
      if (workspace.workspaceId !== active.binding.workspaceId) {
        const updatedBinding: LocalProjectBinding = {
          ...active.binding,
          localRootPath: workspace.path || active.binding.localRootPath,
          workspaceId: workspace.workspaceId,
          updatedAt: new Date().toISOString(),
        }
        updatePersisted(prev => upsertBinding(prev, updatedBinding))
        patchState(prev => prev.activeProject ? { ...prev, activeProject: { ...prev.activeProject, binding: updatedBinding } } : prev)
      }

      if (item !== undefined) {
        const prompt = buildWorkItemPrompt({
          enterpriseName: active.enterprise.name,
          programName: active.program.name,
          localRootPath: workspace.path || active.binding.localRootPath,
          repositories: state.projectData?.repositories ?? [],
          item,
        })
        bridge.startSession(workspace.workspaceId, { prompt, whenDraftExists: 'append' })
      } else {
        bridge.startSession(workspace.workspaceId)
      }
      bridge.selectPanel(null)
      bridge.openRightbar(true, false)
    } catch (err) {
      if (disposed) return
      patchState({ error: toWorkbenchFailure(err) })
    } finally {
      if (!disposed) patchState({ busyAction: null })
    }
  }

  const openExistingSession = (sessionId: SessionId): void => {
    bridge.openSession(sessionId)
    bridge.selectPanel(null)
    bridge.openRightbar(true, false)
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
      stopAutoRefresh()
      listeners.clear()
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
    launchWorkItemSession,
    openExistingSession,
    goToDirectoryRebind,
    goToPrograms,
    goToEnterprises,
    goToMcpStep,
    setProgramSearch: (programSearch: string) => { patchState({ programSearch }) },
    setCategoryFilter: (categoryFilter: WorkItemFilter) => { patchState({ categoryFilter }) },
    setIssueQuery: (issueQuery: string) => {
      issueQueryRevision += 1
      patchState({ issueQuery, issuePage: undefined, issuesPageNumber: 0, busyAction: null, error: undefined })
    },
    setSelectedWorkItemId: (selectedWorkItemId: string | number | undefined) => { patchState({ selectedWorkItemId }) },
    setTokenModalOpen: (tokenModalOpen: boolean) => { patchState({ tokenModalOpen }) },
    setSettingsModalOpen: (settingsModalOpen: boolean) => { patchState({ settingsModalOpen }) },
    setError: (error: WorkbenchFailure | undefined) => { patchState({ error }) },
  }
}

export type WorkbenchStore = ReturnType<typeof createWorkbenchStore>

export function useWorkbenchSnapshot(store: WorkbenchStore): WorkbenchSnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}
