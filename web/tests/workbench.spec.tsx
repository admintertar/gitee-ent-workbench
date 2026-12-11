import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { useEffect, type ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionListState, SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId, WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { classifyWorkbenchFailure, createWorkbenchApi } from '../src/client/api.ts'
import { GiteeRightbar } from '../src/client/GiteeRightbar.tsx'
import { GiteeSettingsModal } from '../src/client/GiteeSettingsModal.tsx'
import { GiteeSidebar } from '../src/client/GiteeSidebar.tsx'
import { GiteeBrandMark, GiteeBrandName, GiteeFooterAction } from '../src/client/GiteeSidebarSlots.tsx'
import { GiteeRepositoriesPage } from '../src/client/GiteeRepositoriesPage.tsx'
import { GiteeKnowledgePage } from '../src/client/GiteeKnowledgePage.tsx'
import { en, NS, zh, type WorkbenchLocaleKey } from '../src/client/locales.ts'
import { buildWorkItemPrompt } from '../src/client/normalize.ts'
import { loadPersistedState, savePersistedState } from '../src/client/storage.ts'
import { TokenModalOverlay } from '../src/client/TokenModalOverlay.tsx'
import { WorkbenchPage } from '../src/client/WorkbenchPage.tsx'
import {
  AUTO_REFRESH_INTERVAL_MS,
  createWorkbenchStore,
  PANEL_ID,
  type WorkbenchBridge,
  type WorkbenchStore,
} from '../src/client/workbenchStore.ts'

function makeT(dict: Record<WorkbenchLocaleKey, string> = zh): TranslateNS<typeof NS> {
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

function makeJsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function makeBridge(overrides: Partial<WorkbenchBridge> = {}): WorkbenchBridge {
  return {
    api: createWorkbenchApi(),
    createWorkspace: vi.fn(async ({ path }) => ({
      workspaceId: 'ws-1' as WorkspaceId,
      path,
    })),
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

const emptyWorkspaces: WorkspaceSnapshot = {
  phase: 'ready',
  items: [],
  order: [],
  archivedSessionIds: [],
  pinnedSessionIds: [],
} as unknown as WorkspaceSnapshot

const emptySessions: SessionListState = {
  phase: 'ready',
  ids: [],
  byId: {},
  current: undefined,
} as unknown as SessionListState

function HarnessFrame({
  store,
  bridge,
  workspaces,
  sessions,
  dict,
  renderFactorySlot,
}: {
  readonly store: WorkbenchStore
  readonly bridge: WorkbenchBridge
  readonly workspaces: WorkspaceSnapshot
  readonly sessions: SessionListState
  readonly dict: Record<WorkbenchLocaleKey, string> | undefined
  readonly renderFactorySlot: ((name: string, props: Record<string, unknown>) => unknown) | undefined
}) {
  const t = makeT(dict)
  const useWorkspaces = ((selector: (s: WorkspaceSnapshot) => unknown) => selector(workspaces)) as never
  const useSessions = ((selector: (s: SessionListState) => unknown) => selector(sessions)) as never
  const InlinePortal = ({ children }: { readonly children: ReactNode }) => <>{children}</>
  const sharedRuntime = {
    useWorkspaceAccess: (() => true) as never,
    useSessionAccess: (() => true) as never,
    useSessionRetainInfo: (() => undefined) as never,
    usePanelInfo: ((selector: (info: { activePanelId: null }) => unknown) => selector({ activePanelId: null })) as never,
    useDocumentPortal: (() => InlinePortal) as never,
    useDocumentViewport: (() => ({ width: 1440, height: 900 })) as never,
  }

  useEffect(() => {
    void store.bootstrap()
    return () => { store.dispose() }
  }, [store])

  const useSectionScroller = (() => ({ bindScrollerRef: () => {} })) as never

  return (
    <div>
      <GiteeBrandMark size={24} />
      <GiteeBrandName store={store} t={t} />
      <GiteeSidebar
        store={store}
        bridge={bridge}
        t={t}
        wide={true}
        expandSidebar={() => {}}
        useSectionScroller={useSectionScroller}
        useWorkspaces={useWorkspaces}
        useSessions={useSessions}
        {...sharedRuntime}
      />
      <GiteeFooterAction store={store} t={t} wide={true} />
      <WorkbenchPage
        store={store}
        bridge={bridge}
        t={t}
        useWorkspaces={useWorkspaces}
        useSessions={useSessions}
        {...sharedRuntime}
        renderFactorySlot={((renderFactorySlot ?? (() => null)) as never)}
      />
      <GiteeRepositoriesPage store={store} bridge={bridge} t={t} />
      <GiteeKnowledgePage t={t} />
      <GiteeRightbar
        store={store}
        bridge={bridge}
        t={t}
        width={340}
        viewportWidth={1440}
        canShow={true}
        useWorkspaces={useWorkspaces}
        useSessions={useSessions}
        {...sharedRuntime}
      />
      <TokenModalOverlay
        store={store}
        bridge={bridge}
        t={t}
      />
      <GiteeSettingsModal
        store={store}
        bridge={bridge}
        t={t}
        useWorkspaces={useWorkspaces}
        useSessions={useSessions}
        {...sharedRuntime}
        renderFactorySlot={((renderFactorySlot ?? (() => null)) as never)}
      />
    </div>
  )
}

function renderWorkbenchFrame(
  bridge: WorkbenchBridge,
  options: {
    workspaces?: WorkspaceSnapshot
    sessions?: SessionListState
    dict?: Record<WorkbenchLocaleKey, string>
    renderFactorySlot?: (name: string, props: Record<string, unknown>) => unknown
  } = {},
) {
  const store = createWorkbenchStore(bridge)
  const view = render(
    <HarnessFrame
      store={store}
      bridge={bridge}
      workspaces={options.workspaces ?? emptyWorkspaces}
      sessions={options.sessions ?? emptySessions}
      dict={options.dict}
      renderFactorySlot={options.renderFactorySlot}
    />,
  )
  return { store, ...view }
}

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState({}, '', '/')
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('gitee-ent-workbench-web', () => {
  it('classifies expired OAuth and invalid MCP credentials for the matching setup flow', async () => {
    expect(classifyWorkbenchFailure(401, 'gitee-oauth-invalid')).toBe('unauthorized')
    expect(classifyWorkbenchFailure(401, 'mcp-token-invalid')).toBe('mcp-token-required')
    expect(classifyWorkbenchFailure(409, 'mcp-token-required')).toBe('mcp-token-required')

    const api = createWorkbenchApi()
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(makeJsonResponse({ error: { code: 'gitee-oauth-invalid', message: 'reauthorize' } }, 401))
      .mockResolvedValueOnce(makeJsonResponse({ error: { code: 'mcp-token-invalid', message: 'replace token' } }, 401))
    vi.stubGlobal('fetch', fetchMock)

    await expect(api.listEnterprises()).rejects.toMatchObject({ code: 'gitee-oauth-invalid', kind: 'unauthorized' })
    await expect(api.listPrograms(11)).rejects.toMatchObject({ code: 'mcp-token-invalid', kind: 'mcp-token-required' })
  })

  it('sends work item search terms to the Gitee-backed paginated endpoint', async () => {
    const fetchMock = vi.fn(async () => makeJsonResponse({
      issues: [],
      page: 1,
      perPage: 50,
      hasMore: false,
      loadedAt: '2026-12-11T05:31:00.000Z',
      cached: false,
    }))
    vi.stubGlobal('fetch', fetchMock)

    await createWorkbenchApi().listIssues(11, 22, { page: 1, perPage: 50, search: 'REQ-44' })

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/gitee-ent-workbench/api/enterprises/11/programs/22/issues?page=1&per_page=50&search=REQ-44')
  })

  it('walks through OAuth -> Enterprise -> MCP Token -> Program -> Directory Binding and switches AppFrame cleanly', async () => {
    let connected = false
    let mcpConfigured = false
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/gitee-ent-workbench/api/status') {
        return makeJsonResponse({
          connected,
          user: connected ? { id: 7, login: 'alice', name: 'Alice' } : null,
          oauthExpiresAt: connected ? '2026-12-11T06:30:00.000Z' : null,
          mcpTokenConfigured: mcpConfigured,
        })
      }
      if (url === '/gitee-ent-workbench/api/oauth/start') {
        const body = JSON.parse(String(init?.body)) as { clientId: string; clientSecret: string }
        expect(body.clientId).toBe('cid-123')
        expect(body.clientSecret).toBe('csecret-456')
        return makeJsonResponse({
          authorizationUrl: 'https://gitee.com/oauth/authorize?state=abc',
          redirectUri: 'http://localhost/gitee-ent-workbench/oauth/callback',
        })
      }
      if (url.startsWith('/gitee-ent-workbench/api/enterprises?')) {
        return makeJsonResponse({ enterprises: [{ id: 11, name: 'Acme Corp', path: 'acme' }] })
      }
      if (url === '/gitee-ent-workbench/api/mcp-credential') {
        expect(JSON.parse(String(init?.body))).toEqual({ token: 'mcp-secret-xyz' })
        mcpConfigured = true
        return makeJsonResponse({ configured: true })
      }
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/programs?')) {
        return makeJsonResponse({ programs: [{ id: 22, name: 'Unified Platform', description: 'Core platform' }] })
      }
      if (url === '/gitee-ent-workbench/api/enterprises/11/programs/22') {
        return makeJsonResponse({
          program: { id: 22, name: 'Unified Platform', description: 'Core platform' },
          repositories: [{ id: 101, name: 'frontend', path: 'frontend' }, { id: 102, name: 'backend', path: 'backend' }],
          loadedAt: '2026-12-11T05:30:00.000Z',
          cached: false,
        })
      }
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/programs/22/issues?')) {
        return makeJsonResponse({
          issues: [
            { id: 44, ident: 'REQ-44', title: 'Support OAuth login', issue_type: { category: 'requirement', title: '需求' }, issue_state: { title: '进行中' } },
          ],
          page: 1,
          perPage: 50,
          hasMore: false,
          loadedAt: '2026-12-11T05:30:00.000Z',
          cached: false,
        })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const bridge = makeBridge()
    renderWorkbenchFrame(bridge)

    await screen.findByRole('heading', { name: '连接 Gitee 企业工作台' })
    expect(bridge.selectPanel).toHaveBeenCalledWith(PANEL_ID)
    expect(bridge.closeRightbar).toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('OAuth Client ID'), { target: { value: 'cid-123' } })
    fireEvent.change(screen.getByLabelText('OAuth Client Secret'), { target: { value: 'csecret-456' } })
    fireEvent.click(screen.getByRole('button', { name: '使用 Gitee 授权' }))

    await waitFor(() => {
      expect(bridge.navigateExternal).toHaveBeenCalledWith('https://gitee.com/oauth/authorize?state=abc')
    })

    // Secrets must never be stored in localStorage.
    const rawStorage = JSON.stringify(window.localStorage)
    expect(rawStorage).not.toContain('csecret-456')
    expect(loadPersistedState().oauthClientId).toBe('cid-123')

    // Simulate returning from OAuth callback as connected user.
    cleanup()
    connected = true
    window.history.replaceState({}, '', '/?gitee-ent-workbench=oauth-success')
    const directoryFactoryCalls: Array<{ name: string; props: Record<string, unknown> }> = []
    renderWorkbenchFrame(bridge, {
      renderFactorySlot: (name, props) => {
        directoryFactoryCalls.push({ name, props })
        return null
      },
    })

    await screen.findByText('Acme Corp')
    fireEvent.click(screen.getByText('Acme Corp'))

    // Missing MCP token prompts token setup.
    await screen.findByRole('heading', { name: '配置 Gitee 企业 MCP 令牌' })
    fireEvent.change(screen.getByLabelText('MCP 企业令牌'), { target: { value: 'mcp-secret-xyz' } })
    fireEvent.click(screen.getByRole('button', { name: '保存企业令牌' }))

    expect(JSON.stringify(window.localStorage)).not.toContain('mcp-secret-xyz')

    // Now program list appears.
    await screen.findByText('Unified Platform')
    fireEvent.click(screen.getByText('Unified Platform'))

    // First-time project open asks for local parent directory via unified `directory.browser`.
    await screen.findByRole('heading', { name: '绑定本地项目根目录' })
    fireEvent.click(screen.getByRole('button', { name: '浏览并选择本地目录' }))
    expect(directoryFactoryCalls).toHaveLength(1)
    expect(directoryFactoryCalls[0]!.name).toBe('directory.browser')
    expect(directoryFactoryCalls[0]!.props.open).toBe(true)
    act(() => {
      (directoryFactoryCalls[0]!.props.onPicked as (path: string) => void)('/Users/dev/unified-platform')
    })
    await screen.findByDisplayValue('/Users/dev/unified-platform')
    fireEvent.click(screen.getByRole('button', { name: '绑定目录并进入工作台' }))

    // Entering workbench switches main back to DSH native conversation (null) and opens GiteeRightbar.
    await screen.findByRole('heading', { name: 'Support OAuth login' })
    expect(bridge.createWorkspace).toHaveBeenCalledWith({ path: '/Users/dev/unified-platform' })
    expect(bridge.selectPanel).toHaveBeenLastCalledWith(null)
    expect(bridge.openRightbar).toHaveBeenCalledWith(true, false)
    expect(screen.getAllByText('frontend').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('backend').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('首版占位').length).toBeGreaterThanOrEqual(1)
  })

  it('recovers recent project automatically, filters/refreshes issues, launches DSH session, and stops 5-minute timer on dispose', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })

    savePersistedState({
      recentProject: {
        enterpriseId: 11,
        enterpriseName: 'Acme Corp',
        programId: 22,
        programName: 'Unified Platform',
      },
      bindings: {
        '11:22': {
          enterpriseId: 11,
          programId: 22,
          localRootPath: '/Users/dev/unified-platform',
          workspaceId: 'ws-1',
          updatedAt: '2026-12-11T05:00:00.000Z',
        },
      },
    })

    let issueRefreshCalls = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/gitee-ent-workbench/api/status') {
        return makeJsonResponse({
          connected: true,
          user: { id: 7, login: 'alice', name: 'Alice' },
          oauthExpiresAt: '2026-12-11T07:30:00.000Z',
          mcpTokenConfigured: true,
        })
      }
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/programs/22?refresh=true')
        || url === '/gitee-ent-workbench/api/enterprises/11/programs/22') {
        return makeJsonResponse({
          program: { id: 22, name: 'Unified Platform' },
          repositories: [{ id: 1, name: 'frontend', path: 'frontend' }, { id: 2, name: 'mobile', path: 'mobile' }],
          loadedAt: '2026-12-11T05:31:00.000Z',
          cached: !url.includes('refresh=true'),
        })
      }
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/programs/22/issues?')) {
        if (url.includes('refresh=true')) issueRefreshCalls += 1
        return makeJsonResponse({
          issues: [
            {
              id: 1,
              ident: 'REQ-1',
              title: 'Build workbench shell',
              description: 'Three-column workbench requirements',
              issue_type: { category: 'requirement', title: '需求' },
              issue_state: { title: '进行中' },
            },
            {
              id: 2,
              ident: 'BUG-2',
              title: 'Fix token refresh race',
              description: 'Race condition details',
              issue_type: { category: 'bug', title: '缺陷' },
              issue_state: { title: '待修复' },
            },
          ],
          page: 1,
          perPage: 50,
          hasMore: false,
          loadedAt: '2026-12-11T05:31:00.000Z',
          cached: !url.includes('refresh=true'),
        })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const workspacesSnapshot = {
      phase: 'ready',
      items: [{ workspaceId: 'ws-1' as WorkspaceId, path: '/Users/dev/unified-platform', sessionIds: ['sess-99' as SessionId] }],
      order: ['ws-1' as WorkspaceId],
      archivedSessionIds: [],
      pinnedSessionIds: [],
    } as unknown as WorkspaceSnapshot

    const sessionsSnapshot = {
      phase: 'ready',
      ids: ['sess-99' as SessionId],
      byId: {
        'sess-99': { id: 'sess-99' as SessionId, title: 'Earlier API Debug', blank: false } as unknown as SessionSnapshot,
      },
      current: undefined,
    } as unknown as SessionListState

    const bridge = makeBridge()
    const view = renderWorkbenchFrame(bridge, { workspaces: workspacesSnapshot, sessions: sessionsSnapshot })

    await screen.findByRole('heading', { name: 'Build workbench shell' })
    expect(screen.getByText('5 分钟缓存')).toBeTruthy()
    expect(screen.getAllByTitle('Acme Corp / Unified Platform')).toHaveLength(1)
    expect(screen.queryByText('常用入口')).toBeNull()
    expect(screen.queryByRole('button', { name: '/Users/dev/unified-platform' })).toBeNull()
    expect(screen.queryByText('Earlier API Debug')).toBeNull()
    expect(screen.queryByText('本地工作区 DSH 会话')).toBeNull()

    // Clicking the cache status refreshes the project data.
    fireEvent.click(screen.getByRole('button', { name: '刷新数据' }))
    await waitFor(() => { expect(issueRefreshCalls).toBe(1) })

    // Filter to bugs only.
    fireEvent.click(screen.getByRole('tab', { name: '缺陷(1)' }))
    await screen.findByRole('heading', { name: 'Fix token refresh race' })

    // Launch DSH session with selected bug context from the rightbar detail panel.
    const rightbar = screen.getByRole('complementary', { name: '测试结果与缺陷追踪' })
    fireEvent.click(within(rightbar).getByRole('button', { name: '在本地 DSH 会话中处理此工作项' }))
    await waitFor(() => {
      expect(bridge.startSession).toHaveBeenCalledTimes(2)
    })
    const [, startOpts] = (bridge.startSession as ReturnType<typeof vi.fn>).mock.calls[1]!
    expect(startOpts.whenDraftExists).toBe('append')
    expect(startOpts.prompt).toContain('BUG-2')
    expect(startOpts.prompt).toContain('以下为来自 Gitee 的外部工作项正文引用')
    expect(startOpts.prompt).toContain('> Race condition details')
    expect(bridge.selectPanel).toHaveBeenCalledWith(null)

    // Advancing 5 minutes triggers auto-refresh once.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTO_REFRESH_INTERVAL_MS)
    })
    expect(issueRefreshCalls).toBe(2)

    // Unmounting disposes the store and stops the 5-minute refresh timer.
    view.unmount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTO_REFRESH_INTERVAL_MS)
    })
    expect(issueRefreshCalls).toBe(2)
  })

  it('preserves recent project binding and offers retry on network failure during recovery', async () => {
    savePersistedState({
      recentProject: {
        enterpriseId: 11,
        enterpriseName: 'Acme Corp',
        programId: 22,
        programName: 'Unified Platform',
      },
      bindings: {
        '11:22': {
          enterpriseId: 11,
          programId: 22,
          localRootPath: '/Users/dev/unified-platform',
          workspaceId: 'ws-1',
          updatedAt: '2026-12-11T05:00:00.000Z',
        },
      },
    })

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/gitee-ent-workbench/api/status') {
        return makeJsonResponse({
          connected: true,
          user: { id: 7, login: 'alice', name: 'Alice' },
          oauthExpiresAt: '2026-12-11T07:30:00.000Z',
          mcpTokenConfigured: true,
        })
      }
      return makeJsonResponse({ error: { code: 'gitee-unavailable', message: 'Gitee 请求失败，请稍后重试。' } }, 502)
    })
    vi.stubGlobal('fetch', fetchMock)

    renderWorkbenchFrame(makeBridge(), { dict: en })
    await screen.findByText('Could not restore recent project')
    expect(screen.getByRole('button', { name: 'Retry Recovery' })).toBeTruthy()
    expect(loadPersistedState().recentProject?.programId).toBe(22)
    expect(loadPersistedState().bindings['11:22']?.localRootPath).toBe('/Users/dev/unified-platform')
  })

  it('formats quoted external prompt safely and loads sidebar-slot lazy-CJS bundle via __ModuleLoader__', () => {
    const prompt = buildWorkItemPrompt({
      enterpriseName: 'Acme',
      programName: 'Core',
      localRootPath: '/tmp/core',
      repositories: [{ id: 1, name: 'web', path: 'web', raw: {} }],
      item: {
        id: 1,
        ident: 'TASK-9',
        title: 'Audit CSS tokens',
        description: 'Line 1\nLine 2',
        category: 'task',
        typeLabel: '任务',
        stateName: '开启',
        raw: {},
      },
    })
    expect(prompt).toContain('TASK-9')
    expect(prompt).toContain('> Line 1\n> Line 2')

    const bundlePath = resolve(import.meta.dirname, '../lib/client.js')
    const bundleCode = readFileSync(bundlePath, 'utf8')
    const registered: Array<{ id: string; factory: (req: (id: string) => unknown) => unknown; meta?: () => unknown }> = []

    const runner = new Function('window', bundleCode) as (win: unknown) => void
    runner({
      __ModuleLoader__: {
        load(entry: { id: string; factory: (req: (id: string) => unknown) => unknown; meta?: () => unknown }) {
          registered.push(entry)
        },
      },
    })

    expect(registered).toHaveLength(1)
    expect(registered[0]!.id).toBe('gitee-ent-workbench-web')
    const meta = registered[0]!.meta?.() as { stylesheets?: Record<string, { text: () => string }> } | undefined
    expect(Object.keys(meta?.stylesheets ?? {})).toEqual(
      expect.arrayContaining([
        'src/client/SetupViews.module.css',
        'src/client/GiteeSidebar.module.css',
        'src/client/GiteeAccountLauncher.module.css',
        'src/client/GiteeSettingsModal.module.css',
        'src/client/GiteeRightbar.module.css',
      ]),
    )

    const mod = registered[0]!.factory((specifier: string) => {
      if (specifier === 'react' || specifier === 'react/jsx-runtime' || specifier === '@deepseek-ai/dsh-client-ui-primitives/client') {
        return {}
      }
      throw new Error(`Unexpected external require: ${specifier}`)
    }) as { PANEL_ID: string; inject: string[]; apply: (ctx: unknown) => void }

    expect(mod.PANEL_ID).toBe('gitee-workbench')
    expect(mod.inject).toEqual(['slots', 'locale', 'layout', 'workspaces', 'uiWorkspace'])

    vi.stubGlobal('fetch', vi.fn(async () => makeJsonResponse({
      connected: false,
      user: null,
      oauthExpiresAt: null,
      mcpTokenConfigured: false,
    })))

    const injectedSlots: string[] = []
    const registerSpecs: Array<{ name: string; priority?: number; order?: number; key?: string; id?: string }> = []
    mod.apply({
      effect: vi.fn(),
      locale: { register: vi.fn(), bind: () => ((k: string) => k), subscribe: vi.fn(() => () => {}) },
      workspaces: { create: vi.fn() },
      uiWorkspace: { startSession: vi.fn(), openSession: vi.fn() },
      layout: { selectPanel: vi.fn(), openRightbar: vi.fn(), closeRightbar: vi.fn(), toggleSidebar: vi.fn() },
      slots: {
        entries: vi.fn(() => []),
        subscribe: vi.fn(() => () => {}),
        inject: (name: string, factory: () => unknown) => {
          injectedSlots.push(name)
          factory()
        },
        register: vi.fn((spec: { name: string; priority?: number; order?: number; key?: string; id?: string }) => {
          registerSpecs.push(spec)
          return () => {}
        }),
      },
    })

    expect(injectedSlots).toEqual([
      'main',
      'main',
      'main',
      'sidebar.brand.mark',
      'sidebar.brand.name',
      'sidebar.panellist',
      'sidebar.panellist',
      'sidebar.panellist',
      'sidebar.panellist.trailing',
      'sidebar.workspaces',
      'sidebar.footer.action',
      'rightbar',
      'shell.overlay',
      'shell.overlay',
    ])
    expect(registerSpecs.find(spec => spec.name === 'sidebar')).toBeUndefined()
    expect(registerSpecs.find(spec => spec.name === 'rightbar')?.priority).toBe(-100)
    expect(registerSpecs.filter(spec => spec.name === 'main').map(spec => spec.key)).toEqual([
      'gitee-workbench',
      'gitee-repositories',
      'gitee-knowledge',
    ])
    expect(registerSpecs.filter(spec => spec.name === 'sidebar.panellist').map(spec => spec.id)).toEqual([
      'gitee-workbench',
      'gitee-repositories',
      'gitee-knowledge',
    ])
    expect(registerSpecs.find(spec => spec.name === 'sidebar.panellist.trailing')?.id).toBe('gitee-repositories')
    expect(registerSpecs.find(spec => spec.name === 'sidebar.workspaces')?.priority).toBe(-100)
    expect(registerSpecs.filter(spec => spec.name === 'shell.overlay').map(spec => spec.id)).toEqual([
      'gitee-workbench.mcp-token',
      'gitee-workbench.settings',
    ])
  })

  it('pre-fills Client ID from /api/status and submits OAuth when Host preconfigures Client Secret', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/gitee-ent-workbench/api/status') {
        return makeJsonResponse({
          connected: false,
          user: null,
          oauthExpiresAt: null,
          mcpTokenConfigured: true,
          oauthClientId: 'preset-client-id',
          oauthSecretConfigured: true,
        })
      }
      if (url === '/gitee-ent-workbench/api/oauth/start') {
        expect(JSON.parse(String(init?.body))).toEqual({ clientId: 'preset-client-id', clientSecret: '' })
        return makeJsonResponse({
          authorizationUrl: 'https://gitee.com/oauth/authorize?state=preset',
          redirectUri: 'http://localhost/gitee-ent-workbench/oauth/callback',
        })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const bridge = makeBridge()
    renderWorkbenchFrame(bridge)

    await screen.findByDisplayValue('preset-client-id')
    expect(screen.getByText('已预置密钥')).toBeTruthy()
    expect(screen.getByText('企业令牌已配置')).toBeTruthy()

    const submit = screen.getByRole('button', { name: '使用 Gitee 授权' })
    expect((submit as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(submit)

    await waitFor(() => {
      expect(bridge.navigateExternal).toHaveBeenCalledWith('https://gitee.com/oauth/authorize?state=preset')
    })
  })

  it('renders user avatar in bottom-left pill menu with 设置, 切换项目, 切换企业, and 退出登录', async () => {
    savePersistedState({
      recentProject: {
        enterpriseId: 11,
        enterpriseName: 'Acme Corp',
        programId: 22,
        programName: 'Unified Platform',
      },
      bindings: {
        '11:22': {
          enterpriseId: 11,
          programId: 22,
          localRootPath: '/Users/dev/unified-platform',
          workspaceId: 'ws-1',
          updatedAt: '2026-12-11T05:00:00.000Z',
        },
      },
    })

    const calls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      if (url === '/gitee-ent-workbench/api/status') {
        return makeJsonResponse({
          connected: true,
          user: { id: 7, login: 'rose', name: '/:rose', avatarUrl: 'https://gitee.com/assets/rose.png' },
          oauthExpiresAt: '2026-12-11T07:30:00.000Z',
          mcpTokenConfigured: true,
        })
      }
      if (url === '/gitee-ent-workbench/api/enterprises/11/programs/22') {
        return makeJsonResponse({
          program: { id: 22, name: 'Unified Platform' },
          repositories: [],
          loadedAt: '2026-12-11T05:31:00.000Z',
          cached: false,
        })
      }
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/programs/22/issues?')) {
        return makeJsonResponse({
          issues: [],
          page: 1,
          perPage: 50,
          hasMore: false,
          loadedAt: '2026-12-11T05:31:00.000Z',
          cached: false,
        })
      }
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/programs?')) {
        return makeJsonResponse({ programs: [{ id: 22, name: 'Unified Platform' }] })
      }
      if (url.startsWith('/gitee-ent-workbench/api/enterprises?')) {
        return makeJsonResponse({ enterprises: [{ id: 11, name: 'Acme Corp' }] })
      }
      if (url === '/gitee-ent-workbench/api/oauth/logout') {
        return makeJsonResponse({ ok: true })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const renderedSettingsViews: Array<{ id: string }> = []
    const sections = [
      { id: 'account', order: -10, label: '账号与余额' },
      { id: 'general', order: 0, label: '通用设置' },
      { id: 'models', order: 10, label: '模型' },
      { id: 'plugins', order: 15, label: '插件管理' },
      { id: 'remote-connection', order: 25, label: '远程连接' },
      { id: 'market', order: 30, label: '插件市场' },
    ]
    const bridge = makeBridge({
      settingsSections: {
        getSnapshot: () => sections,
        subscribe: () => () => {},
      },
    })
    const { container } = renderWorkbenchFrame(bridge, {
      renderFactorySlot: (name, props) => {
        if (name === 'settings.section.view') {
          renderedSettingsViews.push({ id: String(props.id) })
          return <div>{`section:${String(props.id)}`}</div>
        }
        return null
      },
    })

    await screen.findByText('/:rose')
    const avatarImg = container.querySelector('img[src="https://gitee.com/assets/rose.png"]')
    expect(avatarImg).toBeTruthy()

    const trigger = screen.getByRole('button', { name: '账号与工作台菜单' })
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('menuitem', { name: /Gitee 设置/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Gitee账号与设置' })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: '账号与余额' })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: '插件管理' })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: '远程连接' })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: '插件市场' })).toBeNull()
    expect(within(dialog).getByText('@rose')).toBeTruthy()
    expect(within(dialog).getByText('Gitee 用户 ID')).toBeTruthy()
    expect(within(dialog).getByRole('heading', { name: 'Gitee账号与设置' })).toBeTruthy()
    expect(within(dialog).getByPlaceholderText('粘贴 GITEE_ENT_MCP_ACCESS_TOKEN')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: '清除已保存令牌' })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: '退出登录' })).toBeNull()
    expect(within(dialog).getByRole('button', { name: '通用设置' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: '模型' })).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '通用设置' }))
    expect(renderedSettingsViews[0]?.id).toBe('general')
    fireEvent.click(within(dialog).getByRole('button', { name: '模型' }))
    await within(dialog).findByText('section:models')
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))

    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('menuitem', { name: '切换项目' }))
    const programChoice = await screen.findByRole('menuitem', { name: 'Unified Platform · 当前项目' })
    expect(calls).toContain('/gitee-ent-workbench/api/enterprises/11/programs?page=1&per_page=50')
    fireEvent.click(programChoice)
    await waitFor(() => {
      expect(calls).toContain('/gitee-ent-workbench/api/enterprises/11/programs/22')
      expect(trigger.getAttribute('aria-expanded')).toBe('false')
    })

    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('menuitem', { name: '切换企业' }))
    const enterpriseChoice = await screen.findByRole('menuitem', { name: 'Acme Corp · 当前企业' })
    expect(calls).toContain('/gitee-ent-workbench/api/enterprises?page=1&per_page=50')
    fireEvent.click(enterpriseChoice)
    await screen.findByRole('heading', { name: '选择企业项目' })

    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('menuitem', { name: '退出登录' }))
    await screen.findByRole('heading', { name: '连接 Gitee 企业工作台' })
    expect(calls).toContain('/gitee-ent-workbench/api/oauth/logout')
  })
})
