import { vi } from 'vitest'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createWorkbenchApi } from '../../src/client/api.ts'
import { NS, zh, type WorkbenchLocaleKey } from '../../src/client/locales.ts'
import type { WorkbenchBridge } from '../../src/client/workbenchStore.ts'

/** 用插件词典模拟 DSH 的命名空间翻译和参数替换。 */
export function makeT(dict: Record<WorkbenchLocaleKey, string> = zh): TranslateNS<typeof NS> {
  return ((key: WorkbenchLocaleKey, params?: Record<string, unknown>) => {
    let text = dict[key] ?? key
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{${k}}`, String(v))
      }
    }
    return text
  }) as TranslateNS<typeof NS>
}

export function makeJsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/** 每次创建独立的调用记录，允许用例替换所需的宿主能力。 */
export function makeBridge(overrides: Partial<WorkbenchBridge> = {}): WorkbenchBridge {
  return {
    api: createWorkbenchApi(),
    createWorkspace: vi.fn(async ({ path }) => ({
      workspaceId: 'ws-1' as WorkspaceId,
      path,
    })),
    connectWorkspace: vi.fn(async () => 'session-new' as SessionId),
    refreshSessions: vi.fn(async () => {}),
    startSession: vi.fn(),
    openSession: vi.fn(),
    selectPanel: vi.fn(),
    openRightbar: vi.fn(),
    closeRightbar: vi.fn(),
    toggleSidebar: vi.fn(),
    navigateExternal: vi.fn(),
    ...overrides,
  }
}

export const emptySessions: SessionListState = {
  phase: 'ready',
  ids: [],
  byId: {},
  current: undefined,
} as unknown as SessionListState
