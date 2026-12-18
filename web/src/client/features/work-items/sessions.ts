/** Work-item session creation, draft leases, and fork binding. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { buildWorkItemPrompt, repositoryPathOf } from '../../normalize.ts'
import { toWorkbenchFailure } from '../../api.ts'
import { upsertBinding, type PersistedWorkbenchState } from '../../storage.ts'
import type { WorkbenchBridge, WorkbenchSnapshot } from '../../workbenchStore.ts'
import type { WorkItemSessionSummary, WorkItemSummary } from '../../types.ts'
import { WORK_ITEM_DRAFT_RENEW_INTERVAL_MS } from './constants.ts'

type SnapshotPatch = Partial<WorkbenchSnapshot> | ((previous: WorkbenchSnapshot) => WorkbenchSnapshot)
type PersistedUpdater = (updater: (previous: PersistedWorkbenchState) => PersistedWorkbenchState) => void

interface WorkItemSessionStoreDependencies {
  readonly bridge: WorkbenchBridge
  readonly getSnapshot: () => WorkbenchSnapshot
  readonly patchState: (patch: SnapshotPatch) => void
  readonly updatePersisted: PersistedUpdater
  readonly isDisposed: () => boolean
}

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

/** Own work-item sessions, Host draft leases, activation, and fork binding. */
export function createWorkItemSessionStore({ bridge, getSnapshot, patchState, updatePersisted, isDisposed }: WorkItemSessionStoreDependencies) {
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
  // Serialize draft registration because DSH can reuse one blank session across item selections.
  let preparingComposer = Promise.resolve()
  const pendingForkBindings = new Map<SessionId, Promise<void>>()
  const boundForkSessions = new Set<SessionId>()
  const openExistingSession = (sessionId: SessionId): void => {
    bridge.openSession(sessionId)
    bridge.selectPanel(null)
  }

  const createWorkItemSession = async (workItemId: number | string): Promise<SessionId> => {
    const active = getSnapshot().activeProject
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
    const item = getSnapshot().issuePage?.issues.find(issue => String(issue.id) === String(workItemId))
    const context = item === undefined ? '' : buildWorkItemPrompt({
      enterpriseName: active.enterprise.name,
      programName: active.program.name,
      localRootPath: binding.localRootPath,
      repositories: getSnapshot().projectData?.repositories ?? [],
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
      repositoryPaths: (getSnapshot().projectData?.repositories ?? [])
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
    const active = getSnapshot().activeProject
    if (active === undefined) throw new Error('尚未选择 Gitee 项目。')
    const item = getSnapshot().issuePage?.issues.find(issue => String(issue.id) === String(workItemId))
    const repositories = getSnapshot().projectData?.repositories ?? []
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
    if (signal?.aborted || isDisposed()) {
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
    if (pending === undefined || isDisposed()) return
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
    const active = getSnapshot().activeProject
    if (active === undefined) throw new Error('尚未选择 Gitee 项目。')
    const workspaceId = active.binding.workspaceId
    const pending = pendingWorkItemComposerBindings.get(sessionId)
    if (pending !== undefined && String(pending.workItemId) !== String(workItemId)) {
      throw new Error('工作项草稿已切换，请重新发送。')
    }
    if (pending === undefined && !workspaceId) throw new Error('当前 DSH Workspace 无效。')
    const item = getSnapshot().issuePage?.issues.find(issue => String(issue.id) === String(workItemId))
    const context = pending?.context ?? (item === undefined ? '' : buildWorkItemPrompt({
      enterpriseName: active.enterprise.name,
      programName: active.program.name,
      localRootPath: active.binding.localRootPath,
      repositories: getSnapshot().projectData?.repositories ?? [],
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
      repositoryPaths: [...(pending?.repositoryPaths ?? (getSnapshot().projectData?.repositories ?? [])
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

    const active = getSnapshot().activeProject
    if (active === undefined || !active.binding.workspaceId) return Promise.resolve()
    const workItemId = Object.entries(getSnapshot().workItemSessions)
      .find(([, sessionIds]) => sessionIds.includes(parentSessionId))?.[0]
    if (workItemId === undefined || getSnapshot().workItemSessions[workItemId]?.includes(childSessionId)) {
      boundForkSessions.add(childSessionId)
      return Promise.resolve()
    }

    const item = getSnapshot().issuePage?.issues.find(issue => String(issue.id) === workItemId)
    const savedSummary = getSnapshot().workItemSessionSummaries[workItemId]
    const context = item === undefined ? '' : buildWorkItemPrompt({
      enterpriseName: active.enterprise.name,
      programName: active.program.name,
      localRootPath: active.binding.localRootPath,
      repositories: getSnapshot().projectData?.repositories ?? [],
      item,
    })
    const attempt = bridge.api.getOrCreateWorkItemSession({
      enterpriseId: active.enterprise.id,
      programId: active.program.id,
      workItemId,
      sessionId: childSessionId,
      workspaceId: active.binding.workspaceId,
      context,
      repositoryPaths: (getSnapshot().projectData?.repositories ?? [])
        .map(repositoryPathOf)
        .filter((fullPath): fullPath is string => fullPath !== undefined),
      ...(item === undefined ? savedSummary === undefined ? {} : { summary: savedSummary } : { summary: toWorkItemSessionSummary(item) }),
      activate: true,
    }).then(() => {
      if (isDisposed()) return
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
      if (!isDisposed()) patchState({ error: toWorkbenchFailure(error) })
      throw error
    }).finally(() => {
      if (pendingForkBindings.get(childSessionId) === attempt) pendingForkBindings.delete(childSessionId)
    })
    pendingForkBindings.set(childSessionId, attempt)
    return attempt
  }

  const openWorkItemSession = async (workItemId: number | string): Promise<SessionId> => {
    const sessionId = getSnapshot().workItemSessions[String(workItemId)]?.[0]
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

  const dispose = (): void => {
    for (const pending of pendingWorkItemComposerBindings.values()) {
      pending.stopLease()
      pending.stopDiscard()
      pending.discard()
    }
    pendingWorkItemComposerBindings.clear()
  }

  return {
    openExistingSession,
    createWorkItemSession,
    createWorkItemComposerSession,
    renewWorkItemComposerSession,
    bindWorkItemSession,
    bindForkedWorkItemSession,
    openWorkItemSession,
    startWorkItemSession,
    dispose,
  }
}
