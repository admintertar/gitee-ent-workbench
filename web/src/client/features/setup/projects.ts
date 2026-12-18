/** 企业与项目选择、项目数据恢复、Workspace 目录绑定及自动刷新。 */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { toWorkbenchFailure } from '../../api.ts'
import { readBinding, savePersistedState, upsertBinding, type PersistedWorkbenchState } from '../../storage.ts'
import type { EnterpriseSummary, LocalProjectBinding, ProgramSummary, RecentProjectRef, WorkItemSessionSummary } from '../../types.ts'
import type { WorkbenchBridge, WorkbenchSnapshot } from '../../workbenchStore.ts'
import { DEFAULT_ISSUES_PER_PAGE } from '../work-items/constants.ts'

type SnapshotPatch = Partial<WorkbenchSnapshot> | ((previous: WorkbenchSnapshot) => WorkbenchSnapshot)

/** 项目模块沿用工作项查询修订号，避免刷新覆盖用户刚切换的筛选结果。 */
interface ProjectSetupDependencies {
  readonly bridge: WorkbenchBridge
  readonly getSnapshot: () => WorkbenchSnapshot
  readonly patchState: (patch: SnapshotPatch) => void
  readonly updatePersisted: (updater: (previous: PersistedWorkbenchState) => PersistedWorkbenchState) => void
  readonly isDisposed: () => boolean
  readonly getIssueQueryRevision: () => number
  readonly currentIssueCacheKey: (search: string) => string
  readonly loadWorkItemFilterData: () => Promise<void>
  readonly autoRefreshIntervalMs: number
}

/** 同时识别 POSIX、Windows 盘符和 UNC 绝对路径，兼容两端保存的目录绑定。 */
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

/** 项目相关动作共享工作台快照，保持各页面看到的项目与目录一致。 */
export function createProjectSetupStore({
  bridge, getSnapshot, patchState, updatePersisted, isDisposed,
  getIssueQueryRevision, currentIssueCacheKey, loadWorkItemFilterData, autoRefreshIntervalMs,
}: ProjectSetupDependencies) {
  let refreshTimer: number | undefined

  const stopAutoRefresh = (): void => {
    if (refreshTimer !== undefined && typeof window !== 'undefined') {
      window.clearInterval(refreshTimer)
      refreshTimer = undefined
    }
  }

  /** 工作台阶段定时刷新当前页，阶段离开和实例销毁时释放计时器。 */
  const startAutoRefresh = (): void => {
    stopAutoRefresh()
    if (isDisposed() || typeof window === 'undefined') return
    refreshTimer = window.setInterval(() => {
      const snapshot = getSnapshot()
      const active = snapshot.activeProject
      if (isDisposed() || snapshot.phase !== 'workbench' || active === undefined) return
      void openProjectData(
        active.enterprise,
        active.program,
        active.binding,
        { page: snapshot.issuesPageNumber, mode: 'open' },
      )
    }, autoRefreshIntervalMs)
  }

  /** 恢复失败后的重新选择沿用同一错误区域，成功后进入企业列表。 */
  const loadEnterprisesList = async (): Promise<void> => {
    patchState({
      busyAction: 'enterprises',
      error: undefined,
      ...(getSnapshot().phase === 'recovery-error' ? { recoveryError: undefined } : {}),
    })
    try {
      const enterprises = await bridge.api.listEnterprises()
      if (isDisposed()) return
      patchState({ enterprises, phase: 'enterprises', busyAction: null })
    } catch (err) {
      if (isDisposed()) return
      const failure = toWorkbenchFailure(err)
      patchState({
        error: failure,
        ...(getSnapshot().phase === 'recovery-error' ? { recoveryError: failure } : {}),
        busyAction: null,
        ...(failure.kind === 'unauthorized' ? { phase: 'oauth' } : {}),
      })
    }
  }

  /** 加载企业项目时保留授权失效和缺少 MCP 凭据的原有跳转。 */
  const loadProgramsList = async (enterprise: EnterpriseSummary, search?: string): Promise<void> => {
    patchState({
      busyAction: 'programs',
      error: undefined,
      ...(getSnapshot().phase === 'recovery-error' ? { recoveryError: undefined } : {}),
    })
    try {
      const programs = await bridge.api.listPrograms(enterprise.id, {
        page: 1,
        perPage: 50,
        ...(search !== undefined ? { search } : {}),
      })
      if (isDisposed()) return
      patchState({ programs, phase: 'programs', busyAction: null })
    } catch (err) {
      if (isDisposed()) return
      const failure = toWorkbenchFailure(err)
      if (failure.kind === 'unauthorized') {
        patchState({ error: failure, phase: 'oauth', busyAction: null })
      } else if (failure.kind === 'mcp-token-required') {
        patchState({ error: failure, mcpReturnTarget: 'programs', phase: 'mcp-token', busyAction: null })
      } else {
        patchState({
          error: failure,
          ...(getSnapshot().phase === 'recovery-error' ? { recoveryError: failure } : {}),
          busyAction: null,
        })
      }
    }
  }

  let menuChoiceRequest = 0

  /** 菜单可连续切换，只允许最后一次加载结果更新可选企业和项目。 */
  const loadMenuChoices = async (kind: 'enterprises' | 'programs' | 'all'): Promise<void> => {
    const request = ++menuChoiceRequest
    const enterprise = getSnapshot().selectedEnterprise ?? getSnapshot().activeProject?.enterprise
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
    if (isDisposed()) return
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

  /** DSH 完成 Workspace 连接后回写规范路径，早期连接失败允许后续显式操作重试。 */
  const ensureWorkspaceSession = async (
    binding: LocalProjectBinding,
    forceStart = false,
    preparedWorkspace?: Awaited<ReturnType<WorkbenchBridge['createWorkspace']>>,
  ): Promise<void> => {
    try {
      const workspace = preparedWorkspace ?? await bridge.createWorkspace({ path: binding.localRootPath })
      if (isDisposed()) return
      if (workspace.workspaceId !== binding.workspaceId && getSnapshot().activeProject !== undefined) {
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
      // 启动阶段 Workspace 控制器可能仍在连接，后续显式创建会话会再次尝试。
    }
  }

  /** 并行读取项目和当前工作项页，校验查询修订号后再恢复会话关联与本地绑定。 */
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
    const issueRevision = options.issueRevision ?? getIssueQueryRevision()
    if (mode === 'recover') {
      patchState({ phase: 'recovering', recoveryError: undefined, error: undefined })
    } else {
      patchState({ busyAction: 'load-project', error: undefined })
    }

    try {
      const query = getSnapshot()
      const [proj, issues] = await Promise.all([
        bridge.api.loadProject(enterprise.id, program.id),
        bridge.api.listIssues(enterprise.id, program.id, {
          page,
          perPage: DEFAULT_ISSUES_PER_PAGE,
          search: query.issueQuery,
          ...(query.categoryFilter === 'all' ? {} : { category: query.categoryFilter }),
          ...(query.assigneeFilter ? { assigneeId: query.assigneeFilter } : {}),
          ...(query.stateFilter ? { stateIds: query.stateFilter } : {}),
        }),
      ])
      if (isDisposed() || issueRevision !== getIssueQueryRevision()) return
      const bindings = await bridge.api.listWorkItemSessions(enterprise.id, program.id)
      if (isDisposed() || issueRevision !== getIssueQueryRevision()) return

      const normalizedEnterprise: EnterpriseSummary = { id: enterprise.id, name: enterprise.name }
      const resolvedProgram = proj.program
      const recent: RecentProjectRef = {
        enterpriseId: normalizedEnterprise.id,
        enterpriseName: normalizedEnterprise.name,
        programId: resolvedProgram.id,
        programName: resolvedProgram.name,
      }
      const selectedWorkItemId = getSnapshot().selectedWorkItemId !== undefined
        && issues.issues.some(item => item.id === getSnapshot().selectedWorkItemId)
        ? getSnapshot().selectedWorkItemId
        : undefined

      let activeBinding = binding
      let workspace = options.workspace
      if (options.initWorkspace && workspace === undefined) {
        try {
          workspace = await bridge.createWorkspace({ path: binding.localRootPath })
          if (isDisposed()) return
        } catch (workspaceError) {
          if (isDisposed()) return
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
      const readyPersisted = { ...getSnapshot().persisted, recentProject: recent }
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
          category: getSnapshot().categoryFilter,
          search: currentIssueCacheKey(getSnapshot().issueQuery.trim()),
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
      if (isDisposed()) return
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

  const chooseEnterprise = async (enterprise: EnterpriseSummary): Promise<void> => {
    patchState({ selectedEnterprise: enterprise, pendingProgram: undefined })
    if (!getSnapshot().mcpTokenConfigured) {
      patchState({ mcpReturnTarget: 'programs', phase: 'mcp-token' })
      return
    }
    await loadProgramsList(enterprise)
  }

  /** 复用历史目录绑定，目录已失效时回到绑定步骤让用户修正。 */
  const chooseProgram = async (program: ProgramSummary): Promise<void> => {
    const enterprise = getSnapshot().selectedEnterprise
    if (enterprise === undefined) return
    patchState({ pendingProgram: program })
    const existingBinding = readBinding(getSnapshot().persisted, enterprise.id, program.id)
    if (existingBinding !== undefined) {
      try {
        const workspace = await bridge.createWorkspace({ path: existingBinding.localRootPath })
        if (isDisposed()) return
        await openProjectData(enterprise, program, existingBinding, { mode: 'open', initWorkspace: true, workspace })
      } catch (err) {
        if (isDisposed()) return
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

  /** 先由 DSH 创建并规范化 Workspace，再保存绑定和打开项目。 */
  const bindDirectory = async (rawPath: string): Promise<void> => {
    const enterprise = getSnapshot().selectedEnterprise ?? getSnapshot().activeProject?.enterprise
    const program = getSnapshot().pendingProgram ?? getSnapshot().activeProject?.program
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
      if (isDisposed()) return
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
      if (isDisposed()) return
      patchState({ error: toWorkbenchFailure(err), busyAction: null })
    }
  }

  /** 显式刷新沿用调用时的查询修订号，筛选变化后丢弃旧结果。 */
  const refreshActiveProject = async (): Promise<void> => {
    const active = getSnapshot().activeProject
    if (active === undefined) return
    const revision = getIssueQueryRevision()
    await openProjectData(
      active.enterprise,
      active.program,
      active.binding,
      { page: 1, mode: 'open', issueRevision: revision },
    )
  }

  const goToDirectoryRebind = (): void => {
    const active = getSnapshot().activeProject
    if (active !== undefined) {
      patchState({
        selectedEnterprise: active.enterprise,
        pendingProgram: active.program,
        error: undefined,
        phase: 'bind-directory',
      })
    } else {
      patchState({ error: undefined, phase: 'bind-directory' })
    }
  }

  const goToPrograms = async (): Promise<void> => {
    const enterprise = getSnapshot().selectedEnterprise
    if (enterprise !== undefined) {
      await loadProgramsList(enterprise)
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
    loadEnterprisesList,
    loadProgramsList,
    loadMenuChoices,
    openProjectData,
    chooseEnterprise,
    chooseProgram,
    bindDirectory,
    refreshActiveProject,
    goToDirectoryRebind,
    goToPrograms,
    goToEnterprises,
    goToMcpStep,
    startAutoRefresh,
    stopAutoRefresh,
  }
}

export type ProjectSetupStore = ReturnType<typeof createProjectSetupStore>
