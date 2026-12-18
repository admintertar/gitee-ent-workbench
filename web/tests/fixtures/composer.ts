import { onTestFinished, vi } from 'vitest'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createWorkbenchApi } from '../../src/client/api.ts'
import { savePersistedState } from '../../src/client/storage.ts'
import { createWorkbenchStore, type WorkbenchBridge } from '../../src/client/workbenchStore.ts'
import { makeBridge } from './bridge.ts'

/** 模拟已绑定项目的会话与输入状态，用例结束时自动释放 store。 */
export async function createComposerStore(apiOverrides: Partial<WorkbenchBridge['api']> = {}) {
  savePersistedState({
    recentProject: { enterpriseId: 11, enterpriseName: 'Acme Corp', programId: 22, programName: 'Unified Platform' },
    bindings: {
      '11:22': {
        enterpriseId: 11, programId: 22, localRootPath: '/Users/dev/unified-platform',
        workspaceId: 'ws-1', updatedAt: '2026-12-11T05:00:00.000Z',
      },
    },
  })
  const createBinding = vi.fn<WorkbenchBridge['api']['getOrCreateWorkItemSession']>(async input => ({
    sessionId: input.sessionId, existing: input.activate === true,
  }))
  const discardDraft = vi.fn<WorkbenchBridge['api']['discardWorkItemSessionDraft']>().mockResolvedValue({ ok: true })
  const api: WorkbenchBridge['api'] = {
    ...createWorkbenchApi(),
    getStatus: async () => ({
      connected: true, user: { id: 7, login: 'alice', name: 'Alice' }, oauthExpiresAt: null, mcpTokenConfigured: true,
    }),
    loadProject: async () => ({
      program: { id: 22, name: 'Unified Platform', raw: {} }, repositories: [], loadedAt: '', cached: false,
    }),
    listIssues: async () => ({
      issues: [{
        id: 45, ident: 'TASK-45', title: 'Prepare composer context', description: 'Context details',
        category: 'task', typeLabel: '任务', stateName: '进行中', labels: [], raw: {},
      }],
      page: 1, perPage: 20, hasMore: false, loadedAt: '', cached: false,
    }),
    listWorkItemSessions: async () => ({ bindings: [] }),
    getWorkItemDetail: async () => ({
      detail: {}, children: [], childrenCount: 0, relatedIssues: [], pullRequests: [], attachments: [], notes: [], operationLogs: [],
    }),
    listEnterpriseMembers: async () => ({ members: [], cached: false }),
    listIssueTypes: async () => ({ types: [], cached: false }),
    getOrCreateWorkItemSession: createBinding,
    discardWorkItemSessionDraft: discardDraft,
    ...apiOverrides,
  }
  const release = vi.fn()
  type ComposerSessionState = {
    promptAttempted: boolean
    inputPhase: 'plain' | 'adjudicating' | 'submitting' | 'sending'
    readonly sessionListeners: Set<() => void>
    readonly inputListeners: Set<() => void>
  }
  const sessionStates = new Map<string, ComposerSessionState>()
  const stateFor = (sessionId: SessionId): ComposerSessionState => {
    let state = sessionStates.get(sessionId)
    if (state === undefined) {
      state = { promptAttempted: false, inputPhase: 'plain', sessionListeners: new Set(), inputListeners: new Set() }
      sessionStates.set(sessionId, state)
    }
    return state
  }
  const bridge = makeBridge({
    api,
    retainSession: sessionId => {
      const state = stateFor(sessionId)
      const notifySession = (listener: () => void) => { state.sessionListeners.add(listener); return () => { state.sessionListeners.delete(listener) } }
      const notifyInput = (listener: () => void) => { state.inputListeners.add(listener); return () => { state.inputListeners.delete(listener) } }
      return {
        sessionId, release,
        binding: {
          session: {
            getSnapshot: () => ({ promptAttempted: state.promptAttempted }),
            subscribe: notifySession,
          },
          ctx: {
            get: () => ({ input: { for: () => ({ state: {
              getSnapshot: () => ({ phase: state.inputPhase }),
              subscribe: notifyInput,
            } }) } }),
          },
        },
      } as SessionReference
    },
  })
  const store = createWorkbenchStore(bridge)
  onTestFinished(() => store.dispose())
  await store.bootstrap()
  return {
    store, bridge, release, createBinding, discardDraft,
    setPromptAttempted: (value: boolean, sessionId: SessionId = 'session-new' as SessionId) => {
      const state = stateFor(sessionId)
      state.promptAttempted = value
      for (const listener of [...state.sessionListeners]) listener()
    },
    setInputPhase: (value: ComposerSessionState['inputPhase'], sessionId: SessionId = 'session-new' as SessionId) => {
      const state = stateFor(sessionId)
      state.inputPhase = value
      for (const listener of [...state.inputListeners]) listener()
    },
  }
}
