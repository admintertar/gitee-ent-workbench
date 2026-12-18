/** 工作台共享状态容器，组合账号、项目引导及工作项功能，供各个插槽同步订阅。 */
import { useSyncExternalStore } from 'react'
import { DEFAULT_ISSUES_PER_PAGE, WORK_ITEM_DRAFT_RENEW_INTERVAL_MS } from './features/work-items/constants.ts'
import { createWorkItemBrowserStore } from './features/work-items/browser.ts'
import { createWorkItemSessionStore } from './features/work-items/sessions.ts'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { StartSessionOptions } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkbenchApiClient } from './api.ts'
import { consumeOAuthQueryNotice, createAccountStore } from './features/account/store.ts'
import { createProjectSetupStore } from './features/setup/projects.ts'
import { createSetupStore } from './features/setup/store.ts'
import {
  loadPersistedState,
  savePersistedState,
  type PersistedWorkbenchState,
} from './storage.ts'
import type {
  EnterpriseSummary,
  IssuePageSnapshot,
  IssuePageCacheEntry,
  LocalProjectBinding,
  ProgramSummary,
  ProjectDataSnapshot,
  WorkbenchFailure,
  WorkbenchUser,
  WorkItemCategory,
  WorkItemDetailSnapshot,
  WorkItemFilterData,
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
export { DEFAULT_ISSUES_PER_PAGE, WORK_ITEM_DRAFT_RENEW_INTERVAL_MS }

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

// 保留历史入口，现有调用方可继续从 workbenchStore 导入路径校验函数。
export { isAbsolutePath } from './features/setup/projects.ts'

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

  let disposed = false
  let settingsOpener: ((sectionId?: string) => void) | undefined
  let initialPanelSyncComplete = false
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

  const patchState = (updater: Partial<WorkbenchSnapshot> | ((prev: WorkbenchSnapshot) => WorkbenchSnapshot)): void => {
    if (disposed) return
    const prevPhase = state.phase
    state = typeof updater === 'function' ? updater(state) : { ...state, ...updater }
    if (state.phase !== prevPhase) {
      syncFrameMode(state.phase)
      if (state.phase === 'workbench') projects.startAutoRefresh()
      else projects.stopAutoRefresh()
    }
    for (const listener of [...listeners]) listener()
  }

  const updatePersisted = (updater: (prev: PersistedWorkbenchState) => PersistedWorkbenchState): void => {
    const next = updater(state.persisted)
    savePersistedState(next)
    patchState({ persisted: next })
  }

  // 工作项浏览和会话模块分别管理请求缓存、异步修订号与草稿释放。
  const workItemBrowser = createWorkItemBrowserStore({
    bridge,
    getSnapshot: () => state,
    patchState,
    isDisposed: () => disposed,
  })
  const workItemSessions = createWorkItemSessionStore({
    bridge,
    getSnapshot: () => state,
    patchState,
    updatePersisted,
    isDisposed: () => disposed,
  })
  const {
    cachedIssuePage,
    currentIssueCacheKey,
    loadWorkItemFilterData,
    retryWorkItemFilterData,
    searchIssues,
    loadMoreIssues,
    loadWorkItemDetail,
    loadWorkItemDetailSection,
  } = workItemBrowser
  const {
    openExistingSession,
    createWorkItemSession,
    createWorkItemComposerSession,
    renewWorkItemComposerSession,
    bindWorkItemSession,
    bindForkedWorkItemSession,
    openWorkItemSession,
    startWorkItemSession,
  } = workItemSessions

  // 各功能模块共享快照与更新入口，跨模块动作继续由既有公开 store 方法暴露。
  const projects = createProjectSetupStore({
    bridge,
    getSnapshot: () => state,
    patchState,
    updatePersisted,
    isDisposed: () => disposed,
    getIssueQueryRevision: workItemBrowser.getIssueQueryRevision,
    currentIssueCacheKey,
    loadWorkItemFilterData,
    autoRefreshIntervalMs: AUTO_REFRESH_INTERVAL_MS,
  })
  const setup = createSetupStore({
    bridge,
    getSnapshot: () => state,
    patchState,
    isDisposed: () => disposed,
    syncBootingFrame: () => syncFrameMode('booting'),
    projects,
  })
  const account = createAccountStore({
    bridge,
    getSnapshot: () => state,
    patchState,
    isDisposed: () => disposed,
    onAuthorized: setup.bootstrap,
  })
  const { bootstrap, saveMcpToken } = setup
  const { startOAuth, reopenOAuthAuthorization, logout, deleteMcpToken } = account
  const {
    chooseEnterprise,
    chooseProgram,
    bindDirectory,
    loadProgramsList,
    loadMenuChoices,
    refreshActiveProject,
    goToDirectoryRebind,
    goToPrograms,
    goToEnterprises,
    goToMcpStep,
  } = projects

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
      workItemSessions.dispose()
      settingsOpener = undefined
      projects.stopAutoRefresh()
      account.dispose()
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
      workItemBrowser.invalidateIssueQuery()
      patchState({ assigneeFilter, issuePage: undefined, issuesPageNumber: 0, selectedWorkItemId: undefined, busyAction: null })
      void searchIssues(state.issueQuery)
    },
    setStateFilter: (stateFilter: string) => {
      if (stateFilter === state.stateFilter) return
      workItemBrowser.invalidateIssueQuery()
      patchState({ stateFilter, issuePage: undefined, issuesPageNumber: 0, selectedWorkItemId: undefined, busyAction: null })
      void searchIssues(state.issueQuery)
    },
    setCategoryFilter: (categoryFilter: WorkItemFilter) => {
      if (categoryFilter === state.categoryFilter) return
      workItemBrowser.invalidateIssueQuery()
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
      workItemBrowser.invalidateIssueQuery()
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
