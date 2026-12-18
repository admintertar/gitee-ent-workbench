import { onTestFinished, vi } from 'vitest'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { WorkbenchStore } from '../../src/client/workbenchStore.ts'
import type { WorkbenchSlotInjected } from '../../src/client/WorkbenchSlotInjected.ts'
import { makeJsonResponse } from './bridge.ts'

/** 保存插槽注册参数，供测试核对插件声明和实际挂载状态。 */
interface SlotSpec {
  name: string
  priority?: number
  order?: number
  key?: string
  id?: string
  label?: string | (() => string)
  inject?: () => WorkbenchSlotInjected
}

/** 模拟加载入口所需的 DSH 服务，测试结束时逆序释放插件副作用。 */
export function createClientRuntime() {
  const registerSpecs: SlotSpec[] = []
  const registeredEntries = new Set<{ spec: SlotSpec }>()
  const mainEntries = new Set<{ spec: SlotSpec }>()
  const livePanelEntryIds = new Set<string>()
  const trailingPanelEntryIds = new Set<string>()
  const declarationListeners = new Map<string, Array<() => void>>()
  const declaredSlots = new Set([
    'sidebar.brand.mark', 'sidebar.brand.name', 'sidebar.workspaces', 'settings.launcher',
    'sidebar.settings', 'settings.section', 'settings.section.icon', 'shell.overlay',
  ])
  const waitingRegistrations = new Map<string, Set<() => void>>()
  let workbenchStore: WorkbenchStore | undefined
  const effectDisposers: Array<() => void> = []
  onTestFinished(() => {
    for (const dispose of [...effectDisposers].reverse()) dispose()
  })

  // 插槽声明后再安装等待中的注入项，模拟 DSH 的延迟注册。
  const declareSlot = (name: string): void => {
    declaredSlots.add(name)
    for (const install of [...(waitingRegistrations.get(name) ?? [])]) install()
    for (const listener of declarationListeners.get(name) ?? []) listener()
  }

  const installInjectedSlot = (factory: () => unknown): (() => void) => {
    const result = factory()
    if (result !== null && typeof result === 'object' && Symbol.iterator in result) {
      const disposers = [...result as Iterable<() => void>]
      return () => { for (const dispose of disposers.reverse()) dispose() }
    }
    return typeof result === 'function' ? result as () => void : () => {}
  }

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url === '/gitee-ent-workbench/api/status') {
      return makeJsonResponse({ connected: true, user: { id: 7, login: 'alice', name: 'Alice' }, oauthExpiresAt: '2026-12-11T08:00:00.000Z', mcpTokenConfigured: false })
    }
    if (url === '/gitee-ent-workbench/api/ssh-key') return makeJsonResponse({ configured: true, publicKey: 'ssh-ed25519 AAAA fixture' })
    if (url.startsWith('/gitee-ent-workbench/api/enterprises?page=')) {
      return makeJsonResponse({ enterprises: [{ id: 11, name: 'Acme Corp' }] })
    }
    if (url === '/gitee-ent-workbench/api/mcp-credential' && init?.method === 'POST') {
      return makeJsonResponse({ configured: true })
    }
    if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/programs?')) {
      return makeJsonResponse({ programs: [{ id: 22, name: 'Unified Platform' }] })
    }
    if (url === '/gitee-ent-workbench/api/enterprises/11/programs/22') {
      return makeJsonResponse({
        program: { id: 22, name: 'Unified Platform' },
        repositories: [{ id: 101, name: 'web', path: 'web' }],
        overview: { issues_count: 0, features_count: 0, tasks_count: 0, bugs_count: 0 },
        loadedAt: '2026-12-11T05:00:00.000Z',
        cached: false,
      })
    }
    if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/work-item-sessions?')) return makeJsonResponse({ bindings: [] })
    if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/programs/22/issues?')) {
      return makeJsonResponse({ issues: [], page: 1, perPage: 20, hasMore: false, loadedAt: '2026-12-11T05:00:00.000Z', cached: false })
    }
    throw new Error(`Unexpected fetch: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  const context = {
    effect: vi.fn((run: () => (() => void) | void) => {
      const dispose = run()
      const stop = vi.fn(() => { dispose?.() })
      effectDisposers.push(stop)
      return stop
    }),
    locale: { register: vi.fn(), bind: () => ((k: string) => k), subscribe: vi.fn(() => () => {}) },
    workspaces: { create: vi.fn(async ({ path }: { path: string }) => ({ workspaceId: 'ws-1' as WorkspaceId, path })) },
    sessions: { refresh: vi.fn(async () => {}) },
    uiWorkspace: { startSession: vi.fn(), openSession: vi.fn() },
    contextMenus: { register: vi.fn(() => () => {}) },
    accountUi: {
      getSnapshot: () => ({ view: { status: 'signed-out' }, failed: false }),
      clientMetadata: (locale: string) => ({ version: '0.3.0-test', locale, timezoneOffsetSeconds: 28_800 }),
    },
    on: vi.fn(() => () => {}),
    remoteAccess: { whenAccess: vi.fn((_action: string, callback: () => (() => void) | void) => {
      const dispose = callback()
      return () => { dispose?.() }
    }) },
    remote: { account: {
      getProfile: vi.fn(async () => ({ ok: true, value: null })),
      getBalance: vi.fn(async () => ({ ok: true, value: null })),
      hasRunningAccountTasks: vi.fn(async () => ({ ok: true, value: false })),
      signOut: vi.fn(async () => ({ ok: true, value: { status: 'signed-out' } })),
    } },
    layout: { selectPanel: vi.fn(), openRightbar: vi.fn(), closeRightbar: vi.fn(), toggleSidebar: vi.fn() },
    slots: {
      entries: vi.fn((name: string) => [...registeredEntries]
        .filter(entry => entry.spec.name === name)
        .map(entry => ({ options: entry.spec }))),
      subscribe: vi.fn(() => () => {}),
      subscribeDeclaration: vi.fn((name: string, listener: () => void) => {
        const listeners = declarationListeners.get(name) ?? []
        listeners.push(listener)
        declarationListeners.set(name, listeners)
        return () => { declarationListeners.set(name, listeners.filter(entry => entry !== listener)) }
      }),
      inject: (name: string, factory: () => unknown) => {
        if (!declaredSlots.has(name)) {
          let activeDisposer: (() => void) | undefined
          const install = (): void => {
            activeDisposer = installInjectedSlot(factory)
          }
          const pending = waitingRegistrations.get(name) ?? new Set<() => void>()
          pending.add(install)
          waitingRegistrations.set(name, pending)
          return () => {
            pending.delete(install)
            activeDisposer?.()
            activeDisposer = undefined
          }
        }
        return installInjectedSlot(factory)
      },
      register: vi.fn((spec: SlotSpec) => {
        if (!declaredSlots.has(spec.name)) throw new Error(`slot "${spec.name}" is not declared`)
        if ((spec.name === 'sidebar.panellist' || spec.name === 'sidebar.panellist.trailing')
          && [...registeredEntries].some(entry => entry.spec.name === spec.name
            && entry.spec.id === spec.id && (entry.spec.priority ?? 0) === (spec.priority ?? 0))) {
          throw new Error(`slot "${spec.name}" already has an entry with id "${spec.id}"`)
        }
        registerSpecs.push(spec)
        const entry = { spec }
        registeredEntries.add(entry)
        if (spec.name === 'sidebar.panellist' && spec.id !== undefined) livePanelEntryIds.add(spec.id)
        if (spec.name === 'sidebar.panellist.trailing' && spec.id !== undefined) trailingPanelEntryIds.add(spec.id)
        if (spec.name === 'main') mainEntries.add(entry)
        workbenchStore ??= spec.inject?.().store
        for (const listener of declarationListeners.get(spec.name) ?? []) listener()
        return () => {
          registeredEntries.delete(entry)
          mainEntries.delete(entry)
          if (spec.name === 'sidebar.panellist' && spec.id !== undefined
            && ![...registeredEntries].some(current => current.spec.name === spec.name && current.spec.id === spec.id)) {
            livePanelEntryIds.delete(spec.id)
          }
          if (spec.name === 'sidebar.panellist.trailing' && spec.id !== undefined
            && ![...registeredEntries].some(current => current.spec.name === spec.name && current.spec.id === spec.id)) {
            trailingPanelEntryIds.delete(spec.id)
          }
          for (const listener of declarationListeners.get(spec.name) ?? []) listener()
        }
      }),
    },
  }

  return {
    context,
    declareSlot,
    registerSpecs,
    registeredEntries,
    mainEntries,
    livePanelEntryIds,
    trailingPanelEntryIds,
    get workbenchStore() { return workbenchStore },
  }
}
