import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { useEffect, useState, type ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { SessionListState, SessionReference, SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId, WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AccountSnapshot } from '@deepseek-ai/dsh-client-ui-settings-account/client'
import { classifyWorkbenchFailure, createWorkbenchApi } from '../src/client/api.ts'
import { GiteeSidebar } from '../src/client/features/sidebar/GiteeSidebar.tsx'
import { GiteeAccountSettingsLauncher, GiteeAccountSettingsSection } from '../src/client/features/account/GiteeAccountSettingsSection.tsx'
import { GiteeDeepSeekAccountIcon, GiteeDeepSeekAccountSection } from '../src/client/features/deepseek-account/GiteeDeepSeekAccountSection.tsx'
import { formatBalance } from '../src/client/formatDeepSeekBalance.ts'
import { createRepositoryCount, createWorkItemCount } from '../src/client/features/sidebar/GiteeMainPanels.tsx'
import { GiteeBrandMark, GiteeBrandName } from '../src/client/features/sidebar/GiteeSidebarSlots.tsx'
import { GiteeRepositoriesPage } from '../src/client/features/repositories/GiteeRepositoriesPage.tsx'
import { GiteeKnowledgePage } from '../src/client/features/knowledge/GiteeKnowledgePage.tsx'
import { GiteeBugsPage, GiteeRequirementsPage, GiteeTasksPage } from '../src/client/features/work-items/GiteeWorkItemsPage.tsx'
import { en, NS, zh, type WorkbenchLocaleKey } from '../src/client/locales.ts'
import { buildWorkItemPrompt, classifyWorkItemCategory, repositoryPathOf } from '../src/client/normalize.ts'
import { loadPersistedState, savePersistedState } from '../src/client/storage.ts'
import { WorkbenchPage } from '../src/client/features/overview/WorkbenchPage.tsx'
import {
  AUTO_REFRESH_INTERVAL_MS,
  WORK_ITEM_DRAFT_RENEW_INTERVAL_MS,
  createWorkbenchStore,
  PANEL_ID,
  OVERVIEW_PANEL_ID,
  REPOSITORIES_PANEL_ID,
  KNOWLEDGE_PANEL_ID,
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

const sidebarCss = readFileSync(resolve(import.meta.dirname, '../src/client/features/sidebar/GiteeSidebar.module.css'), 'utf8')
const workItemsCss = readFileSync(resolve(import.meta.dirname, '../src/client/features/work-items/GiteeWorkItemsPage.module.css'), 'utf8')

function HarnessFrame({
  store,
  bridge,
  workspaces,
  sessions,
  sessionStatuses,
  dict,
  renderFactorySlot,
  showAccountLauncher,
  openNativeSettings,
  openDeepSeekSignIn,
  deepSeekAccount,
  deepSeekAccountOperations,
}: {
  readonly store: WorkbenchStore
  readonly bridge: WorkbenchBridge
  readonly workspaces: WorkspaceSnapshot
  readonly sessions: SessionListState
  readonly sessionStatuses: ReadonlyMap<string, { readonly running: boolean }>
  readonly dict: Record<WorkbenchLocaleKey, string> | undefined
  readonly renderFactorySlot: ((name: string, props: Record<string, unknown>) => unknown) | undefined
  readonly showAccountLauncher: boolean | undefined
  readonly openNativeSettings: ((sectionId?: string) => void) | undefined
  readonly openDeepSeekSignIn: (() => void) | undefined
  readonly deepSeekAccount: { readonly view: unknown; readonly details?: AccountSnapshot['details']; readonly failed: boolean; readonly revision?: number } | undefined
  readonly deepSeekAccountOperations: {
    readonly hasRunningTasks: () => Promise<boolean>
    readonly signOut: () => Promise<void>
  } | undefined
}) {
  const [settingsSectionId, setSettingsSectionId] = useState<string>()
  const [accountPageId, setAccountPageId] = useState<string>()
  const openSettings = (sectionId?: string): void => {
    openNativeSettings?.(sectionId)
    if (sectionId === 'account') {
      setSettingsSectionId(undefined)
      setAccountPageId('account')
    } else {
      setAccountPageId(undefined)
      setSettingsSectionId(sectionId ?? 'general')
    }
  }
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
    useSessionStatus: ((selector: (statuses: ReadonlyMap<string, { running: boolean }>) => unknown) => selector(sessionStatuses)) as never,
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
      {showAccountLauncher ? (
        <GiteeAccountSettingsLauncher
          wide={true}
          settingsOpen={settingsSectionId !== undefined || accountPageId !== undefined}
          settingsShortcut={{ keys: ['⌘', ','], aria: 'Meta+Comma' }}
          openSettings={openSettings}
          openOnboarding={() => {}}
          store={store}
          t={t}
        />
      ) : null}
      {settingsSectionId === 'gitee-account' ? (
        <div role="region" aria-label="Gitee 设置页容器">
          <GiteeAccountSettingsSection close={() => { setSettingsSectionId(undefined) }} store={store} t={t} />
        </div>
      ) : settingsSectionId === 'models' ? (
        <div role="region" aria-label="模型">原生设置项：models</div>
      ) : null}
      {accountPageId === 'account' ? (
        <div role="region" aria-label="DeepSeek 账号与余额页">
          <GiteeDeepSeekAccountSection t={t} useDeepSeekAccountPanel={selector => selector({
            view: deepSeekAccount?.view as AccountSnapshot['view'],
            details: deepSeekAccount?.details,
            failed: deepSeekAccount?.failed ?? false,
            revision: deepSeekAccount?.revision ?? 0,
          }) as never}
            refreshDeepSeekAccount={async () => {}}
            openDeepSeekSignIn={openDeepSeekSignIn ?? (() => {})}
            deepSeekAccount={deepSeekAccountOperations ?? { hasRunningTasks: async () => false, signOut: async () => {} }} />
        </div>
      ) : null}
      {showAccountLauncher ? <button type="button" onClick={() => { store.openSettings('models') }}>打开原生模型设置</button> : null}
      {showAccountLauncher ? <button type="button" onClick={() => { openSettings('account') }}>打开账号与余额</button> : null}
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
    </div>
  )
}

function renderWorkbenchFrame(
  bridge: WorkbenchBridge,
  options: {
    workspaces?: WorkspaceSnapshot
    sessions?: SessionListState
    sessionStatuses?: ReadonlyMap<string, { readonly running: boolean }>
    dict?: Record<WorkbenchLocaleKey, string>
    renderFactorySlot?: (name: string, props: Record<string, unknown>) => unknown
    showAccountLauncher?: boolean
    openNativeSettings?: (sectionId?: string) => void
    openDeepSeekSignIn?: () => void
    deepSeekAccount?: { readonly view: unknown; readonly details?: AccountSnapshot['details']; readonly failed: boolean; readonly revision?: number }
    deepSeekAccountOperations?: {
      readonly hasRunningTasks: () => Promise<boolean>
      readonly signOut: () => Promise<void>
    }
  } = {},
) {
  const store = createWorkbenchStore(bridge)
  const view = render(
    <HarnessFrame
      store={store}
      bridge={bridge}
      workspaces={options.workspaces ?? emptyWorkspaces}
      sessions={options.sessions ?? emptySessions}
      sessionStatuses={options.sessionStatuses ?? new Map()}
      dict={options.dict}
      renderFactorySlot={options.renderFactorySlot}
      showAccountLauncher={options.showAccountLauncher}
      openNativeSettings={options.openNativeSettings}
      openDeepSeekSignIn={options.openDeepSeekSignIn}
      deepSeekAccount={options.deepSeekAccount}
      deepSeekAccountOperations={options.deepSeekAccountOperations}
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

describe('gitee-ent-workbench', () => {
  it('hides panel counts while the sidebar is collapsed', () => {
    const snapshot = {
      projectData: {
        repositories: [{ id: 1, name: 'repo', path: 'group/repo', raw: {} }],
        overview: { categoryCounts: { requirement: 2, task: 3, bug: 4 }, raw: {} },
      },
    }
    const store = {
      getSnapshot: () => snapshot,
      subscribe: () => () => {},
    } as unknown as WorkbenchStore

    const RepositoryCount = createRepositoryCount(store)
    const TaskCount = createWorkItemCount(store, 'task')
    const CountHarness = ({ wide }: { readonly wide: boolean }) => (
      <>
        <RepositoryCount wide={wide} />
        <TaskCount wide={wide} />
      </>
    )

    const { rerender } = render(<CountHarness wide={false} />)
    expect(document.body.textContent).toBe('')

    rerender(<CountHarness wide={true} />)
    expect(document.body.textContent).toBe('13')
  })

  it('formats DeepSeek wallet values with the Platform precision rules', () => {
    expect(formatBalance({ currency: 'CNY', balance: '0' })).toBe('¥0.00')
    expect(formatBalance({ currency: 'CNY', balance: '-0.00' })).toBe('¥0.00')
    expect(formatBalance({ currency: 'CNY', balance: '0.001' })).toBe('<¥0.01')
    expect(formatBalance({ currency: 'USD', balance: '-0.001' })).toBe('-$0.01')
    expect(formatBalance({ currency: 'CNY', balance: '1234.567' })).toBe('¥1,234.56')
    expect(formatBalance({ currency: 'CNY', balance: '-1.225' })).toBe('-¥1.23')
    expect(formatBalance({ currency: 'CNY', balance: '1e+3' })).toBe('¥1,000.00')
  })

  it('reveals detail scrollbars after pointer or scroll activity and lets description scrolling hand off', () => {
    expect(workItemsCss).toContain('.detailPanel:not(.detailScrollbarsVisible)')
    expect(workItemsCss).toContain('transition: --dsh-scrollbar-thumb 100ms linear')
    expect(workItemsCss).toContain('overscroll-behavior-y: auto')
    expect(workItemsCss).toContain('.detailSplitDragging .detailSplitter::after')
  })

  it('keeps work-item scrolling inside the sidebar workspaces slot', () => {
    expect(sidebarCss).toContain('data-gitee-workbench-sidebar')
  })

  it('orders pinned work-item sessions first and applies archived filters', async () => {
    savePersistedState({
      recentProject: { enterpriseId: 11, enterpriseName: 'Acme Corp', programId: 22, programName: 'Unified Platform' },
      bindings: { '11:22': { enterpriseId: 11, programId: 22, localRootPath: '/Users/dev/unified-platform', workspaceId: 'ws-1', updatedAt: '2026-12-11T05:30:00.000Z' } },
    })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input).replace('http://localhost', '')
      if (url === '/gitee-ent-workbench/api/status') return makeJsonResponse({
        connected: true, user: { id: 1, name: 'Alice' }, oauthExpiresAt: null, mcpTokenConfigured: true,
        oauthClientId: null, oauthSecretConfigured: false,
      })
      if (url === '/gitee-ent-workbench/api/enterprises/11/programs/22') return makeJsonResponse({
        program: { id: 22, name: 'Unified Platform', description: '' }, repositories: [], overview: {}, loadedAt: '2026-12-11T05:30:00.000Z', cached: false,
      })
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/programs/22/issues?')) return makeJsonResponse({
        issues: [], page: 1, perPage: 20, hasMore: false, loadedAt: '2026-12-11T05:30:00.000Z', cached: false,
      })
      if (url === '/gitee-ent-workbench/api/enterprises/11/work-item-sessions?program_id=22') return makeJsonResponse({
        bindings: [
          { workItemId: 1, sessionId: 'session-ordinary', summary: { ident: 'TASK-1', title: 'Ordinary', category: 'task', typeLabel: '任务', stateName: '待处理' } },
          { workItemId: 2, sessionId: 'session-pinned', summary: { ident: 'TASK-2', title: 'Pinned', category: 'task', typeLabel: '任务', stateName: '待处理' } },
          { workItemId: 3, sessionId: 'session-archived', summary: { ident: 'TASK-3', title: 'Archived', category: 'task', typeLabel: '任务', stateName: '待处理' } },
        ],
      })
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/issues?')) return makeJsonResponse({ issues: [], cached: false })
      if (url.startsWith('/gitee-ent-workbench/api/issue-types?')) return makeJsonResponse({ types: [], cached: false })
      throw new Error(`Unexpected fetch: ${url}`)
    }))
    const sessions = {
      phase: 'ready', ids: ['session-ordinary', 'session-pinned', 'session-archived'],
      byId: Object.fromEntries(['session-ordinary', 'session-pinned', 'session-archived'].map(id => [id, {
        id, title: id, displayTitle: id, blank: false, updatedAt: 1, running: false, retainedBy: { mainView: 0 },
      }])), current: undefined,
    } as unknown as SessionListState
    const workspaces = {
      phase: 'ready', items: [], order: [], pinnedSessionIds: ['session-pinned'], archivedSessionIds: ['session-archived'],
    } as unknown as WorkspaceSnapshot
    const bridge = makeBridge()
    renderWorkbenchFrame(bridge, { sessions, workspaces })

    const cards = await screen.findAllByRole('button').then(buttons => buttons.filter(button => button.className.includes('workItemCard')))
    expect(cards.map(card => card.textContent)).toEqual([
      expect.stringContaining('Pinned'),
      expect.stringContaining('Ordinary'),
    ])
    fireEvent.click(screen.getByRole('button', { name: '视图选项' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '全部对话（显示已归档）' }))
    expect(await screen.findByText('TASK-3')).toBeTruthy()
    expect(screen.getByText('session-archived')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '视图选项' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '仅显示已归档' }))
    expect(await screen.findByText('TASK-3')).toBeTruthy()
    expect(screen.getByText('session-archived')).toBeTruthy()
    expect(screen.queryByText(/TASK-1 · session-ordinary/)).toBeNull()
  })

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

  it('uses Gitee issue type category ahead of its display name when classifying work items', () => {
    expect(classifyWorkItemCategory({ issue_type: { category: 'task', title: 'BUG' } }, 'BUG-1'))
      .toEqual({ category: 'task', typeLabel: 'BUG' })
    expect(classifyWorkItemCategory({ issue_type: { category: 'bug', title: '修复' } }, 'TASK-1'))
      .toEqual({ category: 'bug', typeLabel: '修复' })
  })

  it('normalizes project overview counts returned by Host', async () => {
    const fetchMock = vi.fn(async () => makeJsonResponse({
      overview: { issues_count: 114, features_count: 1, tasks_count: 101, bugs_count: 12 },
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(createWorkbenchApi().loadProjectOverview(11, 22)).resolves.toMatchObject({
      totalCount: 114,
      categoryCounts: { requirement: 1, task: 101, bug: 12 },
    })
  })

  it('sends work item search terms to the Gitee-backed paginated endpoint', async () => {
    const fetchMock = vi.fn(async () => makeJsonResponse({
      issues: [],
      page: 1,
      perPage: 20,
      hasMore: false,
      loadedAt: '2026-12-11T05:31:00.000Z',
      cached: false,
    }))
    vi.stubGlobal('fetch', fetchMock)

    await createWorkbenchApi().listIssues(11, 22, { page: 1, search: 'REQ-44' })

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/gitee-ent-workbench/api/enterprises/11/programs/22/issues?page=1&per_page=20&search=REQ-44')
  })

  it('reads and generates the local Gitee SSH public key through the Host API', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(makeJsonResponse({ configured: false, publicKey: null }))
      .mockResolvedValueOnce(makeJsonResponse({ configured: true, publicKey: 'ssh-ed25519 AAAA fixture' }))
    vi.stubGlobal('fetch', fetchMock)

    const api = createWorkbenchApi()
    await expect(api.getSshKey()).resolves.toEqual({ configured: false, publicKey: null })
    await expect(api.generateSshKey()).resolves.toEqual({ configured: true, publicKey: 'ssh-ed25519 AAAA fixture' })

    expect(fetchMock.mock.calls.map(call => [String(call[0]), call[1]?.method])).toEqual([
      ['/gitee-ent-workbench/api/ssh-key', undefined],
      ['/gitee-ent-workbench/api/ssh-key', 'POST'],
    ])
  })

  it('loads work-item detail data through the Host route', async () => {
    const fetchMock = vi.fn(async () => makeJsonResponse({ detail: { id: 44 }, children: [], childrenCount: 0 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(createWorkbenchApi().getWorkItemDetail(11, 44)).resolves.toMatchObject({ detail: { id: 44 } })
    expect(String(fetchMock.mock.calls[0]?.[0]))
      .toBe('/gitee-ent-workbench/api/enterprises/11/issues/44/detail')
  })

  it('loads work-item detail sections through their on-demand Host route', async () => {
    const fetchMock = vi.fn(async () => makeJsonResponse({ section: 'notes', data: { total_count: 0, data: [] }, cached: false }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(createWorkbenchApi().getWorkItemDetailSection(11, 44, 'notes')).resolves.toEqual({ total_count: 0, data: [] })
    expect(String(fetchMock.mock.calls[0]?.[0]))
      .toBe('/gitee-ent-workbench/api/enterprises/11/issues/44/detail/notes')
  })

  it('sends the selected work-item category to the paginated endpoint', async () => {
    const fetchMock = vi.fn(async () => makeJsonResponse({
      issues: { total_count: 12, data: [] },
      page: 1,
      perPage: 20,
      hasMore: false,
      loadedAt: '2026-12-14T03:00:00.000Z',
      cached: false,
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(createWorkbenchApi().listIssues(11, 22, { page: 1, category: 'bug' }))
      .resolves.toMatchObject({ totalCount: 12 })

    await createWorkbenchApi().listIssues(11, 22, { page: 1, category: 'bug', assigneeId: '7', stateIds: ['900'] })

    expect(String(fetchMock.mock.calls[1]?.[0]))
      .toBe('/gitee-ent-workbench/api/enterprises/11/programs/22/issues?page=1&per_page=20&category=bug&assignee_id=7&issue_state_ids=900')
  })

  async function createComposerStore(apiOverrides: Partial<WorkbenchBridge['api']> = {}) {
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

  it('marks the overview, repository and knowledge page headers for window dragging', async ({ onTestFinished }) => {
    const { store, bridge } = await createComposerStore()
    onTestFinished(() => store.dispose())
    const t = makeT()
    const overviewProps = { store, bridge, t, renderFactorySlot: () => null } as Parameters<typeof WorkbenchPage>[0]
    const { container } = render(<>
      <WorkbenchPage {...overviewProps} />
      <GiteeRepositoriesPage store={store} bridge={bridge} t={t} />
      <GiteeKnowledgePage t={t} />
    </>)

    expect(screen.getByRole('heading', { name: 'Unified Platform' }).closest('header[data-window-drag]')).toBeTruthy()
    expect(screen.getByRole('heading', { name: zh.panelRepositories, level: 1 }).closest('header[data-window-drag]')).toBeTruthy()
    const knowledgeHeader = screen.getByRole('heading', { name: zh.panelKnowledge }).closest('main')?.firstElementChild
    expect(knowledgeHeader?.matches('header[data-window-drag][aria-hidden="true"]')).toBe(true)
    expect(container.querySelectorAll('[data-window-drag]')).toHaveLength(3)
  })

  it('keeps selected work-item context off the project overview', async ({ onTestFinished }) => {
    const { store, bridge } = await createComposerStore()
    onTestFinished(() => store.dispose())
    store.setSelectedWorkItemId(45)
    const props = { store, bridge, t: makeT(), renderFactorySlot: () => null } as Parameters<typeof WorkbenchPage>[0]

    const { container } = render(<WorkbenchPage {...props} />)

    expect(await screen.findByRole('heading', { name: 'Unified Platform' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: '当前工作项上下文' })).toBeNull()
    expect(container.querySelector('pre')).toBeNull()
  })

  it.each([
    { Page: GiteeRequirementsPage, category: 'requirement', title: zh.filterRequirement },
    { Page: GiteeTasksPage, category: 'task', title: zh.filterTask },
    { Page: GiteeBugsPage, category: 'bug', title: zh.filterBug },
  ] as const)('marks the $category page header for window dragging', async ({ Page, category, title }) => {
    const { store, bridge } = await createComposerStore()
    onTestFinished(() => store.dispose())
    const Inline = ({ children }: { readonly children: ReactNode }) => <>{children}</>
    const props = {
      store, bridge, category, t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline, renderSlot: () => null, renderFactorySlot: () => null,
    } as Parameters<typeof GiteeTasksPage>[0]
    const { container } = render(<Page {...props} />)

    expect(screen.getByRole('heading', { name: title, level: 1 }).closest('header[data-window-drag]')).toBeTruthy()
    expect(screen.getByRole('textbox', { name: zh.searchWorkItems }).closest('[data-window-drag]')).toBeNull()
    expect(container.querySelectorAll('[data-window-drag]')).toHaveLength(1)
  })

  it('pre-binds a work-item composer before exposing it and activates after its first prompt', async ({ onTestFinished }) => {
    const { store, createBinding, discardDraft } = await createComposerStore()
    onTestFinished(() => store.dispose())
    const controller = new AbortController()
    let resolvePrebind!: () => void
    const prebindGate = new Promise<void>(resolve => { resolvePrebind = resolve })
    createBinding.mockImplementationOnce(async input => {
      await prebindGate
      return { sessionId: input.sessionId, existing: false }
    })
    const exposeComposer = vi.fn((sessionId: SessionId) => sessionId)
    const created = store.createWorkItemComposerSession(45, controller.signal).then(exposeComposer)
    await vi.waitFor(() => { expect(createBinding).toHaveBeenCalledOnce() })
    expect(exposeComposer).not.toHaveBeenCalled()
    const binding = {
      enterpriseId: 11, programId: 22, workItemId: 45, sessionId: 'session-new', workspaceId: 'ws-1',
      context: expect.stringContaining('TASK-45'),
    }
    expect(createBinding.mock.calls[0]?.[0]).toMatchObject({ ...binding, activate: false })

    resolvePrebind()
    const sessionId = await created
    expect(exposeComposer).toHaveBeenCalledWith('session-new')
    expect(store.getSnapshot().workItemSessions).toEqual({})
    await store.bindWorkItemSession(45, sessionId)
    expect(createBinding).toHaveBeenCalledTimes(2)
    expect(createBinding.mock.calls[1]?.[0]).toMatchObject({ ...binding, activate: true })
    expect(store.getSnapshot().workItemSessions['45']).toEqual([sessionId])
    controller.abort()
    expect(discardDraft).not.toHaveBeenCalled()
  })

  it('loads all enterprise members for filters and reuses the result for later renders', async ({ onTestFinished }) => {
    const members = Array.from({ length: 150 }, (_, index) => ({ id: index + 1, username: 'member-' + (index + 1) }))
    const memberPages = vi.fn(async (_enterpriseId: number, options?: { page?: number; per_page?: number }) => {
      const page = options?.page ?? 1
      const start = (page - 1) * 100
      return { members: { total_count: members.length, data: members.slice(start, start + 100) }, cached: false }
    })
    const { store } = await createComposerStore({ listEnterpriseMembers: memberPages })
    onTestFinished(() => store.dispose())

    await vi.waitFor(() => { expect(store.getSnapshot().workItemFilterLoading).toBe(false) })
    expect(memberPages.mock.calls.map(([, options]) => options?.page)).toEqual([1, 2])
    expect(store.getSnapshot().workItemFilters.assignees).toHaveLength(150)

    await store.loadWorkItemFilterData()
    expect(memberPages).toHaveBeenCalledTimes(2)
  })

  it('follows total_count through short member pages and stops when the endpoint returns no records', async ({ onTestFinished }) => {
    const memberPages = vi.fn<WorkbenchBridge['api']['listEnterpriseMembers']>()
      .mockResolvedValueOnce({ members: { total_count: 150, data: Array.from({ length: 60 }, (_, id) => ({ id: id + 1, username: 'first-' + id })) }, cached: false })
      .mockResolvedValueOnce({ members: { total_count: 150, data: Array.from({ length: 60 }, (_, id) => ({ id: id + 61, username: 'second-' + id })) }, cached: false })
      .mockResolvedValueOnce({ members: { total_count: 150, data: [] }, cached: false })
    const { store } = await createComposerStore({ listEnterpriseMembers: memberPages })
    onTestFinished(() => store.dispose())

    await vi.waitFor(() => { expect(store.getSnapshot().workItemFilterLoading).toBe(false) })
    expect(memberPages.mock.calls.map(([, options]) => options?.page)).toEqual([1, 2, 3])
    expect(store.getSnapshot().workItemFilters.assignees).toHaveLength(120)
  })

  it('keeps state filters available when member loading fails and retries only on request', async ({ onTestFinished }) => {
    const memberPages = vi.fn<WorkbenchBridge['api']['listEnterpriseMembers']>().mockRejectedValue(new Error('Member permission denied'))
    const issueTypes = vi.fn<WorkbenchBridge['api']['listIssueTypes']>().mockResolvedValue({
      types: [{ id: 114, category: 'bug', title: 'Defect' }], cached: false,
    })
    const issueStates = vi.fn<WorkbenchBridge['api']['listIssueTypeStates']>().mockResolvedValue({
      states: [{ id: 900, title: 'Open' }], cached: false,
    })
    const { store } = await createComposerStore({
      listEnterpriseMembers: memberPages,
      listIssueTypes: issueTypes,
      listIssueTypeStates: issueStates,
    })
    onTestFinished(() => store.dispose())

    await vi.waitFor(() => { expect(store.getSnapshot().workItemFilterError?.message).toBe('Member permission denied') })
    expect(store.getSnapshot().workItemFilters.statesByCategory.bug).toEqual([{ id: '900', name: 'Open' }])
    expect(store.getSnapshot().error).toBeUndefined()

    await store.loadWorkItemFilterData()
    expect(memberPages).toHaveBeenCalledTimes(1)
    expect(issueTypes).toHaveBeenCalledTimes(1)

    memberPages.mockResolvedValue({ members: [{ id: 7, username: 'alice' }], cached: false })
    await store.retryWorkItemFilterData()
    expect(memberPages).toHaveBeenCalledTimes(2)
    expect(store.getSnapshot().workItemFilterError).toBeUndefined()
    expect(store.getSnapshot().workItemFilters.assignees).toEqual([{ id: '7', name: 'alice' }])
  })

  it('removes the pending composer binding when Host pre-binding fails', async ({ onTestFinished }) => {
    const { store, createBinding } = await createComposerStore()
    onTestFinished(() => store.dispose())
    createBinding.mockRejectedValueOnce(new Error('Host pre-bind failed'))
    await expect(store.createWorkItemComposerSession(45)).rejects.toThrow('Host pre-bind failed')
    expect(store.getSnapshot().workItemSessions).toEqual({})
    await store.bindWorkItemSession(46, 'session-new' as SessionId)
    expect(createBinding.mock.calls.map(([input]) => input)).toMatchObject([
      { workItemId: 45, sessionId: 'session-new', activate: false },
      { workItemId: 46, sessionId: 'session-new', activate: true },
    ])
  })

  it('discards only the prepared draft when closing an unsent work-item composer', async ({ onTestFinished }) => {
    const { store, createBinding, discardDraft } = await createComposerStore()
    onTestFinished(() => store.dispose())
    const controller = new AbortController()
    const sessionId = await store.createWorkItemComposerSession(45, controller.signal)
    const prepared = createBinding.mock.calls[0]?.[0]
    expect(prepared).toMatchObject({ activate: false, draftId: expect.stringMatching(/\S/) })
    expect(discardDraft).not.toHaveBeenCalled()
    controller.abort()
    await vi.waitFor(() => { expect(discardDraft).toHaveBeenCalledOnce() })
    expect(discardDraft.mock.calls[0]).toStrictEqual([{
      enterpriseId: 11, programId: 22, workItemId: 45, sessionId, draftId: prepared?.draftId,
    }])
    expect(store.getSnapshot().workItemSessions).toEqual({})
  })

  it('renews an open composer lease and stops renewal when the draft is discarded', async ({ onTestFinished }) => {
    vi.useFakeTimers()
    const { store, createBinding, discardDraft } = await createComposerStore()
    onTestFinished(() => store.dispose())
    const controller = new AbortController()
    const sessionId = await store.createWorkItemComposerSession(45, controller.signal)
    const draftId = createBinding.mock.calls[0]?.[0].draftId

    await vi.advanceTimersByTimeAsync(WORK_ITEM_DRAFT_RENEW_INTERVAL_MS)
    expect(createBinding).toHaveBeenCalledTimes(2)
    expect(createBinding.mock.calls[1]?.[0]).toMatchObject({
      sessionId, draftId, workItemId: 45, activate: false,
    })

    controller.abort()
    await vi.waitFor(() => { expect(discardDraft).toHaveBeenCalledOnce() })
    await vi.advanceTimersByTimeAsync(WORK_ITEM_DRAFT_RENEW_INTERVAL_MS)
    expect(createBinding).toHaveBeenCalledTimes(2)
  })

  it('retries a failed activation and deduplicates concurrent activation attempts', async ({ onTestFinished }) => {
    const { store, bridge, release, createBinding, setPromptAttempted } = await createComposerStore()
    onTestFinished(() => store.dispose())
    let activationAttempts = 0
    let releaseFirstAttempt!: () => void
    const firstAttempt = new Promise<void>(resolve => { releaseFirstAttempt = resolve })
    createBinding.mockImplementation(async input => {
      if (input.activate !== true) return { sessionId: input.sessionId, existing: false }
      activationAttempts += 1
      if (activationAttempts <= 2) {
        if (activationAttempts === 1) await firstAttempt
        throw new Error('temporary Host failure')
      }
      return { sessionId: input.sessionId, existing: true }
    })
    const Inline = ({ children }: { children: ReactNode }) => <>{children}</>
    const renderSlot = ((_slot: unknown, owner: { readonly onSent: (sessionId: SessionId) => void }) =>
      <button type="button" onClick={() => {
        setPromptAttempted(true)
        owner.onSent('session-new' as SessionId)
      }}>Send prompt</button>) as never
    const props = {
      store, bridge, category: 'task', t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline, renderSlot, renderFactorySlot: () => null,
    } as Parameters<typeof GiteeTasksPage>[0]
    render(<GiteeTasksPage {...props} />)
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))
    const panel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    fireEvent.click(await panel.findByRole('button', { name: 'Send prompt' }))
    fireEvent.click(panel.getByRole('button', { name: 'Send prompt' }))
    await vi.waitFor(() => { expect(activationAttempts).toBe(1) })
    expect(createBinding).toHaveBeenCalledTimes(2)
    releaseFirstAttempt()
    await panel.findByRole('button', { name: '重试绑定 45 会话' })
    fireEvent.click(panel.getByRole('button', { name: zh.workItemCloseDetails }))
    await vi.waitFor(() => { expect(activationAttempts).toBe(2) })
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))
    const reopenedPanel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    const retry = await reopenedPanel.findByRole('button', { name: '重试绑定 45 会话' })
    fireEvent.click(retry)
    await vi.waitFor(() => { expect(bridge.openSession).toHaveBeenCalledOnce() })
    expect(activationAttempts).toBe(3)
    expect(store.getSnapshot().workItemSessions['45']).toEqual(['session-new'])
    expect(release).toHaveBeenCalledOnce()
    fireEvent.click(reopenedPanel.getByRole('button', { name: zh.workItemCloseDetails }))
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))
    const currentPanel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    expect(currentPanel.queryByRole('button', { name: '重试绑定 45 会话' })).toBeNull()
  })

  it('admits a new composer after the gate timeout while retaining and finishing the old send', async ({ onTestFinished }) => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const secondItem = {
      id: 46, ident: 'TASK-46', title: 'Second task', description: '',
      category: 'task' as const, typeLabel: '任务', stateName: '进行中', labels: [], raw: {},
    }
    const { store, bridge, release, createBinding, setPromptAttempted, setInputPhase } = await createComposerStore({
      listIssues: async () => ({
        issues: [
          { id: 45, ident: 'TASK-45', title: 'First task', description: '', category: 'task', typeLabel: '任务', stateName: '进行中', labels: [], raw: {} },
          secondItem,
        ],
        page: 1, perPage: 20, hasMore: false, loadedAt: '', cached: false,
      }),
    })
    onTestFinished(() => store.dispose())
    let connectionIndex = 0
    vi.mocked(bridge.connectWorkspace).mockImplementation(async () => (connectionIndex++ === 0 ? 'session-new' : 'session-second') as SessionId)
    const createSession = vi.fn(async (_workspaceId: WorkspaceId, sessionId: SessionId) => sessionId)
    Object.assign(bridge, { createSession })
    let completeActivation!: () => void
    const activationGate = new Promise<void>(resolve => { completeActivation = resolve })
    createBinding.mockImplementation(async input => {
      if (input.activate === true) {
        await activationGate
        return { sessionId: input.sessionId, existing: true }
      }
      return { sessionId: input.sessionId, existing: false }
    })
    const Inline = ({ children }: { children: ReactNode }) => <>{children}</>
    const renderSlot = ((_slot: unknown, owner: { readonly onSent: (sessionId: SessionId) => void }) =>
      <button type="button" onClick={() => owner.onSent('session-new' as SessionId)}>Send prompt</button>) as never
    const props = {
      store, bridge, category: 'task', t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline, renderSlot, renderFactorySlot: () => null,
    } as Parameters<typeof GiteeTasksPage>[0]
    render(<GiteeTasksPage {...props} />)
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))
    const firstPanel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    await firstPanel.findByRole('button', { name: 'Send prompt' })
    setInputPhase('sending', 'session-new' as SessionId)
    fireEvent.click(firstPanel.getByRole('button', { name: zh.workItemCloseDetails }))
    expect(release).not.toHaveBeenCalled()

    fireEvent.click(await screen.findByRole('button', { name: /TASK-46/ }))
    const secondPanel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    await vi.advanceTimersByTimeAsync(10_000)
    await secondPanel.findByRole('button', { name: 'Send prompt' })
    expect(release).not.toHaveBeenCalled()
    expect(createSession).toHaveBeenCalledOnce()
    expect(createBinding.mock.calls.some(([input]) => input.workItemId === 46 && input.sessionId !== 'session-new' && input.activate === false)).toBe(true)

    setPromptAttempted(true, 'session-new' as SessionId)
    await vi.waitFor(() => {
      expect(createBinding.mock.calls.some(([input]) => input.sessionId === 'session-new' && input.activate === true)).toBe(true)
    })
    setInputPhase('plain', 'session-new' as SessionId)
    expect(release).not.toHaveBeenCalled()
    completeActivation()
    await vi.waitFor(() => { expect(release).toHaveBeenCalledOnce() })

    fireEvent.click(secondPanel.getByRole('button', { name: zh.workItemCloseDetails }))
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))
    const thirdPanel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    await thirdPanel.findByRole('button', { name: 'Send prompt' })
    expect(bridge.connectWorkspace).toHaveBeenCalledTimes(2)
    expect(createSession).toHaveBeenCalledOnce()
  })

  it('pre-binds a composer when details open and releases the unsent draft on close', async ({ onTestFinished }) => {
    const { store, bridge, release, createBinding, discardDraft } = await createComposerStore()
    onTestFinished(() => store.dispose())
    vi.mocked(bridge.createWorkspace).mockClear()
    vi.mocked(bridge.connectWorkspace).mockClear()
    let finishPrebind!: () => void
    createBinding.mockReturnValueOnce(new Promise(resolve => {
      finishPrebind = () => resolve({ sessionId: 'session-new', existing: false })
    }))
    const Inline = ({ children }: { children: ReactNode }) => <>{children}</>
    const props = {
      store, bridge, category: 'task', t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline,
      renderSlot: () => null,
      renderFactorySlot: name => name === 'conversation.content' ? <button>Send prompt</button> : null,
    } as Parameters<typeof GiteeTasksPage>[0]
    render(<GiteeTasksPage {...props} />)
    expect(createBinding).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))
    const panel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    await waitFor(() => { expect(createBinding).toHaveBeenCalledOnce() })
    expect(bridge.createWorkspace).toHaveBeenCalledOnce()
    expect(bridge.connectWorkspace).toHaveBeenCalledOnce()
    const prepared = createBinding.mock.calls[0]?.[0]
    expect(prepared).toMatchObject({ workItemId: 45, activate: false })
    expect(screen.queryByRole('button', { name: 'Send prompt' })).toBeNull()

    await act(async () => { finishPrebind() })
    expect(panel.getByRole('button', { name: 'Send prompt' })).toBeTruthy()
    fireEvent.click(panel.getByRole('button', { name: zh.workItemCloseDetails }))
    expect(release).toHaveBeenCalledOnce()
    expect(discardDraft).toHaveBeenCalledWith(expect.objectContaining({ draftId: prepared?.draftId, workItemId: 45 }))
    expect(createBinding).toHaveBeenCalledOnce()
  })

  it('loads work-item detail sections only when opened and reuses loaded sections', async ({ onTestFinished }) => {
    const detailRequest = vi.fn<WorkbenchBridge['api']['getWorkItemDetail']>().mockResolvedValue({
      detail: { id: 45, title: 'Lazy detail' }, children: [], childrenCount: 0,
    })
    const sectionRequest = vi.fn<WorkbenchBridge['api']['getWorkItemDetailSection']>().mockResolvedValue({ data: [{ id: 77, title: 'Related' }] })
    const { store, bridge } = await createComposerStore({ getWorkItemDetail: detailRequest, getWorkItemDetailSection: sectionRequest })
    onTestFinished(() => store.dispose())
    vi.mocked(bridge.createWorkspace).mockClear()
    vi.mocked(bridge.connectWorkspace).mockClear()
    const Inline = ({ children }: { children: ReactNode }) => <>{children}</>
    const props = {
      store, bridge, category: 'task', t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline,
      renderSlot: () => null, renderFactorySlot: () => null,
    } as Parameters<typeof GiteeTasksPage>[0]
    render(<GiteeTasksPage {...props} />)
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))
    await waitFor(() => { expect(store.getSnapshot().workItemDetailLoading).toBe(false) })
    expect(detailRequest).toHaveBeenCalledOnce()
    expect(sectionRequest).not.toHaveBeenCalled()
    expect(bridge.createWorkspace).toHaveBeenCalledOnce()
    expect(bridge.connectWorkspace).toHaveBeenCalledOnce()

    const panel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    fireEvent.click(panel.getByRole('button', { name: zh.workItemTabRelated }))
    await waitFor(() => { expect(sectionRequest).toHaveBeenCalledOnce() })
    expect(sectionRequest).toHaveBeenCalledWith(11, 45, 'related')
    expect(panel.getByText('Related')).toBeTruthy()

    fireEvent.click(panel.getByRole('button', { name: zh.workItemTabDetails }))
    fireEvent.click(panel.getByRole('button', { name: zh.workItemTabRelated }))
    expect(sectionRequest).toHaveBeenCalledOnce()
  })

  it('shows the root-level Gitee description when the issue list has no description', async () => {
    const detail = { description: '这里是测试工作项的正文，用来测试我们的插件的信息' }
    const { store, bridge } = await createComposerStore({
      listIssues: async () => ({
        issues: [{
          id: 45, ident: 'TASK-45', title: 'Detail body regression', description: '',
          category: 'task', typeLabel: '任务', stateName: '进行中', labels: [], raw: {},
        }],
        page: 1, perPage: 20, hasMore: false, loadedAt: '', cached: false,
      }),
      getWorkItemDetail: async () => ({ detail, children: [], childrenCount: 0 }),
    })
    const Inline = ({ children }: { children: ReactNode }) => <>{children}</>
    const props = {
      store, bridge, category: 'task', t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline,
      renderSlot: () => null, renderFactorySlot: () => null,
    } as Parameters<typeof GiteeTasksPage>[0]
    render(<GiteeTasksPage {...props} />)
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))

    const panel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    const body = detail.description?.trim() || detail.body
    expect(await panel.findByText(body!)).toBeTruthy()
    expect(panel.queryByText(zh.workItemNoDescription)).toBeNull()
    store.dispose()
  })

  it('combines planned start and end dates into one detail field', async ({ onTestFinished }) => {
    const { store, bridge } = await createComposerStore({
      listIssues: async () => ({
        issues: [{
          id: 45, ident: 'TASK-45', title: 'Planned dates', description: '',
          category: 'task', typeLabel: '任务', stateName: '进行中', labels: [], raw: {},
        }],
        page: 1, perPage: 20, hasMore: false, loadedAt: '', cached: false,
      }),
      getWorkItemDetail: async () => ({ detail: {
        plan_started_at: '2025-07-01', deadline: '2025-07-08',
      }, children: [], childrenCount: 0 }),
    })
    onTestFinished(() => store.dispose())
    const Inline = ({ children }: { children: ReactNode }) => <>{children}</>
    const props = {
      store, bridge, category: 'task', t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline,
      renderSlot: () => null, renderFactorySlot: () => null,
    } as Parameters<typeof GiteeTasksPage>[0]
    render(<GiteeTasksPage {...props} />)
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))

    const panel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    const startDate = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date('2025-07-01'))
    const endDate = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date('2025-07-08'))
    expect(await panel.findByText(`${startDate} – ${endDate}`)).toBeTruthy()
    expect(panel.queryByText(zh.workItemPlanStart)).toBeNull()
    expect(panel.queryByText(zh.workItemDeadline)).toBeNull()

    const splitter = panel.getByRole('separator', { name: zh.workItemResizeDetailSections })
    const split = splitter.parentElement
    expect(split).not.toBeNull()
    Object.defineProperty(split!, 'clientHeight', { configurable: true, value: 500 })
    expect(splitter.getAttribute('aria-orientation')).toBe('horizontal')
    fireEvent.keyDown(splitter, { key: 'ArrowDown' })
    expect(splitter.getAttribute('aria-valuenow')).toBe('53')
  })

  it('extracts adjacent Gitee Markdown images and provides image preview controls', async ({ onTestFinished }) => {
    const firstImage = 'https://foruda.gitee.com/images/1755598884677938572/69eddddc_16037135.png'
    const secondImage = 'https://foruda.gitee.com/images/1755598906483594261/678a020f_16037135.png'
    const description = '# Description\n\nHere is text before ![first](' + firstImage + ')![second](' + secondImage + ') and after\n\n**Bold text**\n\n| Screenshot |\n| --- |\n| ![table image](' + secondImage + ') |\n\n![unsafe](http://unsafe.example/image.png)\n\n    ![code](' + firstImage + ')'
    const { store, bridge } = await createComposerStore({
      listIssues: async () => ({
        issues: [{
          id: 45, ident: 'TASK-45', title: 'Markdown description', description: '',
          category: 'task', typeLabel: '任务', stateName: '进行中', labels: [], raw: {},
        }],
        page: 1, perPage: 20, hasMore: false, loadedAt: '', cached: false,
      }),
      getWorkItemDetail: async () => ({ detail: { description }, children: [], childrenCount: 0 }),
    })
    onTestFinished(() => store.dispose())
    const Inline = ({ children }: { children: ReactNode }) => <>{children}</>
    const props = {
      store, bridge, category: 'task', t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline,
      renderSlot: () => null, renderFactorySlot: () => null,
    } as Parameters<typeof GiteeTasksPage>[0]
    render(<GiteeTasksPage {...props} />)
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))

    const panel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    const imageField = within(await panel.findByRole('region', { name: zh.workItemImages }))
    const images = await imageField.findAllByRole('img')
    expect(images).toHaveLength(3)
    expect(images.map(image => image.getAttribute('src'))).toEqual([firstImage, secondImage, secondImage])
    expect(images.map(image => image.getAttribute('loading'))).toEqual(['lazy', 'lazy', 'lazy'])
    expect(panel.getByText(/Here is text before first second and after/)).toBeTruthy()
    expect(panel.getByText('Bold text')).toBeTruthy()
    expect(panel.queryByText(/unsafe\.example/)).toBeNull()
    expect(panel.getByText('![code](' + firstImage + ')')).toBeTruthy()

    const thumbnails = imageField.getAllByRole('button')
    fireEvent.click(thumbnails[0]!)
    const preview = within(screen.getByRole('dialog', { name: 'first' }))
    expect(preview.getByRole('img', { name: 'first' }).getAttribute('src')).toBe(firstImage)

    const previous = preview.getByRole('button', { name: zh.workItemImagePrevious })
    const next = preview.getByRole('button', { name: zh.workItemImageNext })
    expect(previous.hasAttribute('disabled')).toBe(true)
    fireEvent.click(preview.getByRole('button', { name: zh.workItemImageZoomIn }))
    expect(preview.getByText('125%')).toBeTruthy()
    fireEvent.click(preview.getByRole('button', { name: zh.workItemImageRotate }))
    expect(preview.getByRole('img', { name: 'first' }).getAttribute('style')).toContain('90deg')
    fireEvent.click(next)
    expect(preview.getByRole('img', { name: 'second' }).getAttribute('src')).toBe(secondImage)
    expect(previous.hasAttribute('disabled')).toBe(false)
    expect(preview.getByText('100%')).toBeTruthy()
    expect(preview.getByRole('img', { name: 'second' }).getAttribute('style')).toContain('0deg')

    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(preview.getByRole('img', { name: 'table image' }).getAttribute('src')).toBe(secondImage)
    expect(preview.getByRole('button', { name: zh.workItemImageNext }).hasAttribute('disabled')).toBe(true)
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(preview.getByRole('img', { name: 'table image' }).getAttribute('src')).toBe(secondImage)
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    fireEvent.keyDown(window, { key: '+' })
    expect(preview.getByText('125%')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'r' })
    expect(preview.getByRole('img', { name: 'second' }).getAttribute('style')).toContain('90deg')
    fireEvent.keyDown(window, { key: '0' })
    expect(preview.getByText('100%')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('does not start the previous item composer after an external work-item selection change', async ({ onTestFinished }) => {
    const { store, bridge, createBinding } = await createComposerStore()
    onTestFinished(() => store.dispose())
    vi.mocked(bridge.createWorkspace).mockClear()
    vi.mocked(bridge.connectWorkspace).mockClear()
    const Inline = ({ children }: { children: ReactNode }) => <>{children}</>
    const props = {
      store, bridge, category: 'task', t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline,
      renderSlot: () => null, renderFactorySlot: () => null,
    } as Parameters<typeof GiteeTasksPage>[0]
    render(<GiteeTasksPage {...props} />)
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))
    const panel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    await waitFor(() => { expect(createBinding).toHaveBeenCalledOnce() })

    act(() => { store.setSelectedWorkItemId(46) })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(bridge.createWorkspace).toHaveBeenCalledOnce()
    expect(bridge.connectWorkspace).toHaveBeenCalledOnce()
    expect(createBinding).toHaveBeenCalledOnce()
  })

  it('keeps section loading settled when the core detail request fails', async ({ onTestFinished }) => {
    const detailRequest = vi.fn<WorkbenchBridge['api']['getWorkItemDetail']>().mockRejectedValue(new Error('Core detail unavailable'))
    const sectionRequest = vi.fn<WorkbenchBridge['api']['getWorkItemDetailSection']>()
    const { store } = await createComposerStore({ getWorkItemDetail: detailRequest, getWorkItemDetailSection: sectionRequest })
    onTestFinished(() => store.dispose())

    store.setSelectedWorkItemId(45)
    await expect(store.loadWorkItemDetailSection('related')).resolves.toBeUndefined()
    await vi.waitFor(() => { expect(store.getSnapshot().workItemDetailError?.message).toBe('Core detail unavailable') })
    expect(sectionRequest).not.toHaveBeenCalled()
  })

  it('keeps assignee and state filters on five-minute project refreshes', async () => {
    vi.useFakeTimers()
    savePersistedState({
      recentProject: { enterpriseId: 11, enterpriseName: 'Acme Corp', programId: 22, programName: 'Unified Platform' },
      bindings: { '11:22': { enterpriseId: 11, programId: 22, localRootPath: '/Users/dev/unified-platform', workspaceId: 'ws-1', updatedAt: '2026-12-11T05:00:00.000Z' } },
    })
    const issueQueries: URL[] = []
    let filteredIssue = {
      id: 3, ident: 'TASK-ME', title: 'My filtered task', assignee: { id: 7 },
      issue_type: { category: 'task', title: '任务' }, issue_state: { id: 900, title: '处理中' },
    }
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/gitee-ent-workbench/api/status') return makeJsonResponse({ connected: true, user: { id: 7, name: 'Alice' }, mcpTokenConfigured: true })
      if (url.pathname === '/gitee-ent-workbench/api/enterprises/11/programs/22') return makeJsonResponse({
        program: { id: 22, name: 'Unified Platform' }, repositories: [], overview: {}, loadedAt: '2026-12-11T05:00:00.000Z', cached: false,
      })
      if (url.pathname === '/gitee-ent-workbench/api/enterprises/11/work-item-sessions') return makeJsonResponse({ bindings: [] })
      if (url.pathname === '/gitee-ent-workbench/api/enterprises/11/programs/22/issues') {
        issueQueries.push(url)
        const filtered = url.searchParams.get('assignee_id') === '7' && url.searchParams.get('issue_state_ids') === '900'
        return makeJsonResponse({ issues: filtered ? [filteredIssue] : [], page: 1, perPage: 20, hasMore: false, loadedAt: '2026-12-16T00:00:00.000Z', cached: false })
      }
      if (url.pathname === '/gitee-ent-workbench/api/enterprises/11/members') return makeJsonResponse({ members: [] })
      if (url.pathname === '/gitee-ent-workbench/api/issue-types') return makeJsonResponse({ types: [] })
      throw new Error('Unexpected fetch: ' + url.pathname + url.search)
    })
    vi.stubGlobal('fetch', fetchMock)
    const store = createWorkbenchStore(makeBridge())
    try {
      await store.bootstrap()
      store.setAssigneeFilter('7')
      await vi.waitFor(() => { expect(store.getSnapshot().issuePage?.issues).toEqual([]) })
      expect(issueQueries.at(-1)?.searchParams.get('assignee_id')).toBe('7')
      store.setStateFilter('900')
      await vi.waitFor(() => {
        expect(store.getSnapshot().issuePage?.issues).toMatchObject([{ ident: 'TASK-ME', title: 'My filtered task' }])
      })

      const requestsBeforeRefresh = issueQueries.length
      filteredIssue = { ...filteredIssue, id: 4, ident: 'TASK-NEW', title: 'Newly assigned task' }
      await vi.advanceTimersByTimeAsync(AUTO_REFRESH_INTERVAL_MS)

      expect(issueQueries).toHaveLength(requestsBeforeRefresh + 1)
      const refreshedQuery = issueQueries[requestsBeforeRefresh]
      expect(refreshedQuery?.searchParams.get('assignee_id')).toBe('7')
      expect(refreshedQuery?.searchParams.get('issue_state_ids')).toBe('900')
      const refreshedIssues = [{ ident: 'TASK-NEW', title: 'Newly assigned task', assigneeId: 7, stateId: 900 }]
      await vi.waitFor(() => {
        expect(store.getSnapshot()).toMatchObject({
          assigneeFilter: '7', stateFilter: '900', issuePage: { issues: refreshedIssues },
        })
      })

      await store.searchIssues('')
      expect(issueQueries).toHaveLength(requestsBeforeRefresh + 1)
      expect(store.getSnapshot().issuePage?.issues).toMatchObject(refreshedIssues)
    } finally {
      store.dispose()
    }
  })

  it('sends enterprise MCP query options through the Host API client', async () => {
    const fetchMock = vi.fn(async () => makeJsonResponse({ issues: { total_count: 0, data: [] }, cached: false }))
    vi.stubGlobal('fetch', fetchMock)

    const api = createWorkbenchApi()
    await api.listEnterpriseIssues(11, { program_id: '22', issue_type_id: '114', page: 2 })
    await api.listIssueTypes(11, { program_id: 22, category: 'bug' })
    await api.listIssueTypeStates(11, 114, { per_page: 50 })
    await api.getUserInfo()
    await api.listEnterpriseMembers(11, { search: 'alice', ident: 'member' })

    expect(fetchMock.mock.calls.map(call => String(call[0]))).toEqual([
      '/gitee-ent-workbench/api/enterprises/issues?enterprise_id=11&program_id=22&issue_type_id=114&page=2',
      '/gitee-ent-workbench/api/issue-types?enterprise_id=11&program_id=22&category=bug',
      '/gitee-ent-workbench/api/enterprises/11/issue-states?issue_type_id=114&per_page=50',
      '/gitee-ent-workbench/api/user',
      '/gitee-ent-workbench/api/enterprises/11/members?search=alice&ident=member',
    ])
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
          overview: { issues_count: 1, features_count: 1, tasks_count: 0, bugs_count: 0 },
          loadedAt: '2026-12-11T05:30:00.000Z',
          cached: false,
        })
      }
      if (url === '/gitee-ent-workbench/api/ssh-key') return makeJsonResponse({ configured: true, publicKey: 'ssh-ed25519 AAAA fixture' })
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/work-item-sessions?')) return makeJsonResponse({ bindings: [] })
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/programs/22/issues?')) {
        return makeJsonResponse({
          issues: [
            { id: 44, ident: 'REQ-44', title: 'Support OAuth login', issue_type: { category: 'requirement', title: '需求' }, issue_state: { title: '进行中' } },
          ],
          page: 1,
          perPage: 20,
          hasMore: false,
          loadedAt: '2026-12-11T05:30:00.000Z',
          cached: false,
        })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const bridge = makeBridge()
    const { store } = renderWorkbenchFrame(bridge)

    await screen.findByRole('heading', { name: '连接 Gitee 企业工作台' })
    expect(bridge.selectPanel).toHaveBeenCalledWith(PANEL_ID)
    expect(bridge.closeRightbar).toHaveBeenCalled()
    const progress = screen.getByRole('list', { name: '进入工作台的设置进度' })
    expect(within(progress).getAllByRole('listitem')).toHaveLength(4)
    expect(within(progress).getAllByText('连接 Gitee')[0]?.closest('li')?.getAttribute('aria-current')).toBe('step')
    expect(screen.queryByRole('listbox', { name: '工作项' })).toBeNull()

    fireEvent.change(screen.getByLabelText('OAuth Client ID'), { target: { value: 'cid-123' } })
    fireEvent.change(screen.getByLabelText('OAuth Client Secret'), { target: { value: 'csecret-456' } })
    fireEvent.click(screen.getByRole('button', { name: '使用 Gitee 授权' }))

    await waitFor(() => {
      expect(bridge.navigateExternal).toHaveBeenCalledWith('https://gitee.com/oauth/authorize?state=abc')
    })

    // OAuth Client ID and Secret stay in Host-managed credentials.
    const rawStorage = window.localStorage.getItem('gitee-ent-workbench:state:v1') ?? ''
    expect(rawStorage).not.toContain('csecret-456')
    expect(rawStorage).not.toContain('cid-123')
    expect(loadPersistedState()).not.toHaveProperty('oauthClientId')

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
    expect(screen.queryByRole('listbox', { name: '工作项' })).toBeNull()

    // Missing MCP token prompts token setup.
    await screen.findByRole('heading', { name: '配置 Gitee 企业 MCP 令牌' })
    fireEvent.change(screen.getByLabelText('MCP 企业令牌'), { target: { value: 'mcp-secret-xyz' } })
    fireEvent.click(screen.getByRole('button', { name: '切换企业' }))
    await screen.findByText('Acme Corp')
    fireEvent.click(screen.getByText('Acme Corp'))
    await screen.findByRole('heading', { name: '配置 Gitee 企业 MCP 令牌' })
    expect(screen.getByDisplayValue('mcp-secret-xyz')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '保存企业令牌' }))

    expect(JSON.stringify(window.localStorage)).not.toContain('mcp-secret-xyz')

    // Now program list appears.
    await screen.findByText('Unified Platform')
    expect(within(screen.getByRole('list', { name: '进入工作台的设置进度' })).getByText('配置令牌并选择项目').closest('li')
      ?.getAttribute('aria-current')).toBe('step')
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
    fireEvent.click(screen.getByRole('button', { name: '返回项目列表' }))
    await screen.findByText('Unified Platform')
    fireEvent.click(screen.getByText('Unified Platform'))
    await screen.findByRole('heading', { name: '绑定本地项目根目录' })
    expect(screen.getByDisplayValue('/Users/dev/unified-platform')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '绑定目录并进入工作台' }))

    // Entering workbench opens the overview panel without selecting a work item.
    await screen.findByRole('heading', { name: 'Unified Platform' })
    expect(screen.queryByRole('list', { name: '进入工作台的设置进度' })).toBeNull()
    expect(screen.getByRole('list', { name: '工作项会话' })).toBeTruthy()
    expect(screen.queryByRole('listbox', { name: '工作项' })).toBeNull()
    expect(OVERVIEW_PANEL_ID).toBe(PANEL_ID)
    expect([REPOSITORIES_PANEL_ID, KNOWLEDGE_PANEL_ID]).toEqual(['gitee-repositories', 'gitee-knowledge'])
    expect(bridge.createWorkspace).toHaveBeenCalledWith({ path: '/Users/dev/unified-platform' })
    expect(bridge.selectPanel).toHaveBeenLastCalledWith(OVERVIEW_PANEL_ID)
    expect(screen.queryByRole('option', { name: /Support OAuth login/ })).toBeNull()
    expect(bridge.closeRightbar).toHaveBeenCalled()
    expect(screen.getAllByText('frontend').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('backend').length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText('首版占位')).toBeNull()
  })

  it('renders saved work-item summaries for associated sessions during recovery', async () => {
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

    let issueLoadCalls = 0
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
      if (url === '/gitee-ent-workbench/api/enterprises/11/programs/22') {
        return makeJsonResponse({
          program: { id: 22, name: 'Unified Platform' },
          repositories: [{ id: 1, name: 'frontend', path: 'frontend' }, { id: 2, name: 'mobile', path: 'mobile' }],
          overview: { issues_count: 114, features_count: 1, tasks_count: 101, bugs_count: 12 },
          loadedAt: '2026-12-11T05:31:00.000Z',
          cached: false,
        })
      }
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/work-item-sessions?')) return makeJsonResponse({
        bindings: [{
          workItemId: 45,
          sessionId: 'sess-99',
          summary: {
            ident: 'REQ-45',
            title: 'Saved work item title',
            category: 'requirement',
            typeLabel: '需求',
            stateName: '进行中',
            assigneeName: 'Alice',
          },
        }],
      })
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/programs/22/issues?')) {
        issueLoadCalls += 1
        const isBugFilter = url.includes('category=bug')
        return makeJsonResponse({
          issues: {
            total_count: isBugFilter ? 12 : 114,
            data: isBugFilter ? [
              {
                id: 2,
                ident: 'BUG-2',
                title: 'Fix token refresh race',
                description: 'Race condition details',
                issue_type: { category: 'bug', title: '缺陷' },
                issue_state: { title: '待修复' },
              },
            ] : [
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
          },
          page: 1,
          perPage: 20,
          hasMore: true,
          loadedAt: '2026-12-11T05:31:00.000Z',
          cached: false,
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
      ids: ['sess-98' as SessionId, 'sess-99' as SessionId],
      byId: {
        'sess-98': { id: 'sess-98' as SessionId, title: 'Idle session', blank: false } as unknown as SessionSnapshot,
        'sess-99': { id: 'sess-99' as SessionId, title: 'Earlier API Debug', blank: false } as unknown as SessionSnapshot,
      },
      current: undefined,
    } as unknown as SessionListState

    const bridge = makeBridge()
    const view = renderWorkbenchFrame(bridge, {
      workspaces: workspacesSnapshot,
      sessions: sessionsSnapshot,
      sessionStatuses: new Map([['sess-99', { running: true }]]),
    })

    await screen.findByRole('heading', { name: 'Unified Platform' })
    expect(screen.getByRole('list', { name: '工作项会话' })).toBeTruthy()
    expect(screen.queryByText('5 分钟缓存')).toBeNull()
    expect(screen.queryByTitle('Acme Corp / Unified Platform')).toBeNull()
    expect(screen.queryByText('常用入口')).toBeNull()
    expect(screen.queryByRole('button', { name: '/Users/dev/unified-platform' })).toBeNull()
    expect(screen.getByText('REQ-45')).toBeTruthy()
    expect(screen.getByText('Earlier API Debug')).toBeTruthy()
    expect(screen.getByText('Saved work item title')).toBeTruthy()
    expect(screen.getByText('进行中 · Alice')).toBeTruthy()
    expect(screen.queryByText('Idle session')).toBeNull()
    expect(screen.queryByText('本地工作区 DSH 会话')).toBeNull()
    const sessionCards = screen.getAllByRole('button').filter(button => button.className.includes('workItemCard'))
    expect(sessionCards).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '搜索会话' }))
    const sessionSearch = screen.getByRole('searchbox', { name: '搜索会话' })
    fireEvent.change(sessionSearch, { target: { value: 'missing-session' } })
    expect(screen.getByText('没有匹配的会话。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '关闭会话搜索' }))
    expect(screen.getByText('REQ-45')).toBeTruthy()
    expect(screen.getByText('Earlier API Debug')).toBeTruthy()

    // Browsing work-item categories stays in the three main panels.
    expect(screen.queryByRole('tab', { name: '缺陷(12)' })).toBeNull()
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('category=bug'))).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: /Earlier API Debug/ }))
    expect(bridge.openSession).toHaveBeenCalledWith('sess-99')
    expect(bridge.startSession).not.toHaveBeenCalled()

    // Advancing 5 minutes triggers auto-refresh once.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTO_REFRESH_INTERVAL_MS)
    })
    expect(issueLoadCalls).toBe(2)

    // Unmounting disposes the store and stops the 5-minute refresh timer.
    view.unmount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTO_REFRESH_INTERVAL_MS)
    })
    expect(issueLoadCalls).toBe(2)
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

  it('offers recovery retry for a bodyless 404 and shows project-list failures', async () => {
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
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/programs/22')) {
        return new Response(null, { status: 404 })
      }
      if (url === '/gitee-ent-workbench/api/enterprises?page=1&per_page=50') {
        return makeJsonResponse({ error: { code: 'enterprise-list-failed', message: 'Enterprise list is still unavailable.' } }, 502)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    renderWorkbenchFrame(makeBridge(), { dict: en })
    await screen.findByText('工作台接口返回错误（HTTP 404）。')
    expect(screen.getByRole('button', { name: 'Retry Recovery' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Choose Another Project' }))
    await screen.findByText('Enterprise list is still unavailable.')
    expect(screen.getByRole('button', { name: 'Choose Another Project' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Retry Recovery' })).toBeTruthy()
  })

  it('returns to local directory setup when the saved workspace path no longer exists', async () => {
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
      if (url === '/gitee-ent-workbench/api/enterprises/11/programs/22') {
        return makeJsonResponse({
          program: { id: 22, name: 'Unified Platform' },
          repositories: [],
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
    const bridge = makeBridge({
      createWorkspace: vi.fn(async () => {
        const error = new Error('workspace create failed: workspace/invalid-path')
        Object.assign(error, { rpcError: { code: 'workspace/invalid-path', details: { path: '/Users/dev/unified-platform' } } })
        throw error
      }),
    })

    const { store } = renderWorkbenchFrame(bridge)

    await screen.findByRole('heading', { name: '绑定本地项目根目录' })
    expect(screen.getByDisplayValue('/Users/dev/unified-platform')).toBeTruthy()
    expect(screen.getByRole('list', { name: '进入工作台的设置进度' })).toBeTruthy()
    expect(screen.queryByRole('listbox', { name: '工作项' })).toBeNull()
    expect(bridge.createWorkspace).toHaveBeenCalledTimes(1)
    expect(loadPersistedState().recentProject?.programId).toBe(22)
    store.dispose()
  })

  it('formats quoted external prompt safely and loads sidebar-slot lazy-CJS bundle via __ModuleLoader__', async () => {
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
    expect(repositoryPathOf({
      id: 1, name: 'zw-store-control', path: 'zw-store-control',
      fullName: 'ai-play-store/zw-store-control', raw: { path_with_namespace: 'ai-play-store/zw-store-control' },
    })).toBe('ai-play-store/zw-store-control')
    expect(buildWorkItemPrompt({
      enterpriseName: 'Acme', programName: 'Core', localRootPath: '/tmp/core',
      repositories: [{
        id: 1, name: 'zw-store-control', path: 'zw-store-control',
        fullName: 'ai-play-store/zw-store-control', raw: {},
      }], item: {
        id: 1, ident: 'TASK-9', title: 'Audit CSS tokens', description: '', category: 'task',
        typeLabel: '任务', stateName: '开启', raw: {},
      },
    })).toContain('ensure_work_item_repositories')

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
    expect(registered[0]!.id).toBe('gitee-ent-workbench')
    const meta = registered[0]!.meta?.() as { stylesheets?: Record<string, { text: () => string }> } | undefined
    expect(Object.keys(meta?.stylesheets ?? {})).toEqual(
      expect.arrayContaining([
        'src/client/features/setup/SetupViews.module.css',
        'src/client/features/work-items/GiteeWorkItemsPage.module.css',
        'src/client/features/work-items/WorkItemSessionMarker.module.css',
        'src/client/features/account/GiteeAccountLauncher.module.css',
        'src/client/features/account/GiteeAccountSettingsSection.module.css',
        'src/client/features/deepseek-account/GiteeDeepSeekAccountSection.module.css',
        'src/client/features/deepseek-account/GiteeDeepSeekPlatformPage.module.css',
      ]),
    )

    const mod = registered[0]!.factory((specifier: string) => {
      if (specifier === 'react' || specifier === 'react/jsx-runtime' || specifier === '@deepseek-ai/dsh-client-ui-primitives/client') {
        return {}
      }
      throw new Error(`Unexpected external require: ${specifier}`)
    }) as { PANEL_ID: string; inject: string[]; apply: (ctx: unknown) => void }

    expect(mod.PANEL_ID).toBe('gitee-workbench')
    expect(mod.inject).toEqual([
      'slots', 'locale', 'layout', 'workspaces', 'uiWorkspace', 'sessions', 'uiSession.sessionStatus', 'contextMenus',
      'remote', 'remote.account', 'accountUi', 'remoteAccess',
    ])

    const injectedSlots: string[] = []
    const registerSpecs: Array<{
      name: string
      priority?: number
      order?: number
      key?: string
      id?: string
      label?: string | (() => string)
      inject?: () => WorkbenchSlotInjected
    }> = []
    const registeredEntries = new Set<{ spec: (typeof registerSpecs)[number] }>()
    const mainEntries = new Set<{ spec: (typeof registerSpecs)[number] }>()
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
    mod.apply({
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
          injectedSlots.push(name)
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
        register: vi.fn((spec: {
          name: string
          priority?: number
          order?: number
          key?: string
          id?: string
          label?: string | (() => string)
          inject?: () => WorkbenchSlotInjected
        }) => {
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
    })

    await vi.waitFor(() => { expect(workbenchStore?.getSnapshot().phase).toBe('enterprises') })
    expect([...mainEntries].map(entry => entry.spec.key)).toEqual([])
    expect([...livePanelEntryIds]).toEqual([])
    declareSlot('main')
    await vi.waitFor(() => { expect([...registeredEntries].some(entry => entry.spec.key === 'gitee-workbench')).toBe(true) })
    expect([...livePanelEntryIds]).toEqual([])
    declareSlot('sidebar.panellist')
    await vi.waitFor(() => { expect([...livePanelEntryIds]).toEqual(['gitee-workbench']) })
    expect([...registeredEntries].filter(entry => entry.spec.name === 'sidebar.panellist' && entry.spec.id === 'gitee-workbench')).toHaveLength(1)
    expect(registeredEntries.size).toBeGreaterThan(0)
    expect(registerSpecs.find(spec => spec.name === 'sidebar')).toBeUndefined()
    expect(registerSpecs.find(spec => spec.name === 'rightbar')).toBeUndefined()
    expect([...mainEntries].map(entry => entry.spec.key)).toEqual([
      'gitee-workbench',
    ])
    expect(registerSpecs.find(spec => spec.name === 'sidebar.workspaces')?.priority).toBe(-100)
    declareSlot('sidebar.settings')
    await vi.waitFor(() => { expect(registerSpecs.some(spec => spec.name === 'settings.launcher')).toBe(true) })
    declareSlot('sidebar.session.row.trailing')
    await vi.waitFor(() => { expect(workbenchStore).toBeDefined() })
    expect(registerSpecs.find(spec => spec.name === 'settings.launcher')?.priority).toBe(-100)
    expect(registerSpecs.filter(spec => spec.name === 'settings.section').map(spec => ({
      id: spec.id,
      order: spec.order,
      priority: spec.priority,
      label: typeof spec.label === 'function' ? spec.label() : spec.label,
    }))).toEqual([
      { id: 'account', order: -10, priority: -1, label: 'deepSeekAccountNav' },
      { id: 'gitee-account', order: -20, priority: undefined, label: 'giteeAccountSettingsTitle' },
    ])
    expect(registerSpecs.filter(spec => spec.name === 'settings.section.icon').map(spec => spec.id)).toEqual(['account', 'gitee-account'])
    expect(registerSpecs.filter(spec => spec.name === 'shell.overlay').map(spec => spec.id)).toEqual(['gitee-deepseek-platform-page'])

    await workbenchStore!.chooseEnterprise({ id: 11, name: 'Acme Corp' })
    expect(workbenchStore!.getSnapshot().phase).toBe('mcp-token')
    await workbenchStore!.saveMcpToken('local-test-token')
    await vi.waitFor(() => { expect(workbenchStore!.getSnapshot().phase).toBe('programs') })
    await workbenchStore!.chooseProgram({ id: 22, name: 'Unified Platform', raw: {} })
    expect(workbenchStore!.getSnapshot().phase).toBe('bind-directory')
    await workbenchStore!.bindDirectory('/Users/dev/unified-platform')
    await vi.waitFor(() => {
      expect(workbenchStore!.getSnapshot().phase).toBe('workbench')
    })
    await vi.waitFor(() => {
      expect([...mainEntries].map(entry => entry.spec.key)).toEqual([
        'gitee-workbench', 'gitee-repositories', 'gitee-knowledge', 'gitee-requirements', 'gitee-tasks', 'gitee-bugs',
      ])
    })
    await vi.waitFor(() => {
      expect([...livePanelEntryIds]).toEqual(['gitee-workbench', 'gitee-repositories', 'gitee-knowledge', 'gitee-requirements', 'gitee-tasks', 'gitee-bugs'])
    })
    expect([...registeredEntries].some(entry => entry.spec.name === 'sidebar.panellist.trailing')).toBe(false)
    declareSlot('sidebar.panellist.trailing')
    await vi.waitFor(() => {
      expect([...registeredEntries].filter(entry => entry.spec.name === 'sidebar.panellist.trailing')).toHaveLength(4)
    })
    await workbenchStore!.goToEnterprises()
    await vi.waitFor(() => {
      expect(workbenchStore!.getSnapshot().phase).toBe('enterprises')
      expect([...livePanelEntryIds]).toEqual(['gitee-workbench'])
      expect([...trailingPanelEntryIds]).toEqual([])
    })
    expect([...mainEntries].map(entry => entry.spec.key)).toEqual(['gitee-workbench'])
    expect([...registeredEntries].filter(entry => entry.spec.name === 'sidebar.panellist.trailing')).toHaveLength(0)

    await workbenchStore!.chooseEnterprise({ id: 11, name: 'Acme Corp' })
    await vi.waitFor(() => { expect(workbenchStore!.getSnapshot().phase).toBe('programs') })
    await workbenchStore!.chooseProgram({ id: 22, name: 'Unified Platform', raw: {} })
    await vi.waitFor(() => { expect(workbenchStore!.getSnapshot().phase).toBe('workbench') })
    expect([...livePanelEntryIds]).toEqual(['gitee-workbench', 'gitee-repositories', 'gitee-knowledge', 'gitee-requirements', 'gitee-tasks', 'gitee-bugs'])
    expect([...mainEntries].map(entry => entry.spec.key)).toEqual([
      'gitee-workbench', 'gitee-repositories', 'gitee-knowledge', 'gitee-requirements', 'gitee-tasks', 'gitee-bugs',
    ])

    await workbenchStore!.logout()
    await vi.waitFor(() => {
      expect(workbenchStore!.getSnapshot().phase).toBe('oauth')
      expect([...livePanelEntryIds]).toEqual(['gitee-workbench'])
      expect([...registeredEntries].some(entry => entry.spec.name === 'sidebar.panellist.trailing')).toBe(false)
    })
    for (const dispose of [...effectDisposers].reverse()) dispose()
  })

  it('removes a legacy OAuth Client ID from persisted browser state', () => {
    window.localStorage.setItem('gitee-ent-workbench:state:v1', JSON.stringify({
      oauthClientId: 'legacy-client-id',
      bindings: {},
    }))
    expect(loadPersistedState()).not.toHaveProperty('oauthClientId')
    expect(window.localStorage.getItem('gitee-ent-workbench:state:v1')).not.toContain('legacy-client-id')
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

    const settings = await screen.findByText('OAuth 回调地址与客户端配置')
    const disclosure = settings.closest('details') as HTMLDetailsElement
    expect(disclosure.open).toBe(false)
    expect(screen.getByRole('link', { name: '管理 Gitee OAuth 应用' }).getAttribute('href')).toBe('https://gitee.com/oauth/applications')
    expect(screen.getByText('Host 已保存 OAuth 配置')).toBeTruthy()
    expect(screen.getByText('企业令牌已配置')).toBeTruthy()

    const submit = screen.getByRole('button', { name: '使用 Gitee 授权' })
    expect((submit as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(submit)

    await waitFor(() => {
      expect(bridge.navigateExternal).toHaveBeenCalledWith('https://gitee.com/oauth/authorize?state=preset')
    })
  })

  it('keeps a Desktop OAuth link available to reopen or copy after the browser page is closed', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/gitee-ent-workbench/api/status') {
        return makeJsonResponse({
          connected: false,
          user: null,
          oauthExpiresAt: null,
          mcpTokenConfigured: false,
          desktop: true,
          oauthClientId: 'desktop-client-id',
          oauthSecretConfigured: true,
        })
      }
      if (url === '/gitee-ent-workbench/api/oauth/start') {
        return makeJsonResponse({
          authorizationUrl: 'https://gitee.com/oauth/authorize?state=desktop-flow',
          redirectUri: 'http://127.0.0.1:17878/gitee-ent-workbench/oauth/callback',
          desktop: true,
        })
      }
      throw new Error('Unexpected fetch: ' + url)
    }))

    const bridge = makeBridge()
    const { store } = renderWorkbenchFrame(bridge)
    await screen.findByRole('heading', { name: '连接 Gitee 企业工作台' })

    fireEvent.click(screen.getByRole('button', { name: '使用 Gitee 授权' }))

    const copyButton = await screen.findByRole('button', { name: '复制授权链接' })
    const waitingButton = screen.getByRole('button', { name: '正在跳转至 Gitee…' })
    expect((waitingButton as HTMLButtonElement).disabled).toBe(false)
    expect(waitingButton.querySelector('svg')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '使用 Gitee 授权' })).toBeNull()
    expect(screen.getByText('授权链接 10 分钟内有效')).toBeTruthy()
    expect(copyButton.parentElement?.parentElement?.firstElementChild).toBe(copyButton.parentElement)
    expect(copyButton.parentElement?.parentElement?.lastElementChild).toBe(waitingButton)
    expect(bridge.navigateExternal).toHaveBeenCalledTimes(1)

    fireEvent.click(waitingButton)
    expect(bridge.navigateExternal).toHaveBeenCalledTimes(2)
    expect(bridge.navigateExternal).toHaveBeenLastCalledWith('https://gitee.com/oauth/authorize?state=desktop-flow')

    store.dispose()
  })

  it('allows entering a custom OAuth client after expanding the client settings', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/gitee-ent-workbench/api/status') {
        return makeJsonResponse({ connected: false, user: null, oauthExpiresAt: null, mcpTokenConfigured: false, oauthClientId: 'default-client-id', oauthSecretConfigured: true })
      }
      throw new Error(`Unexpected fetch: ${String(input)}`)
    }))

    renderWorkbenchFrame(makeBridge())
    const disclosure = (await screen.findByText('OAuth 回调地址与客户端配置')).closest('details') as HTMLDetailsElement
    fireEvent.click(disclosure.querySelector('summary')!)

    expect(await screen.findByDisplayValue('default-client-id')).toBeTruthy()
    expect(screen.getByLabelText('OAuth Client Secret').getAttribute('placeholder')).toBe('已由 Host 安全保存（留空可直接使用）')
    fireEvent.change(screen.getByLabelText('OAuth Client ID'), { target: { value: 'my-client-id' } })
    expect((screen.getByRole('button', { name: '使用 Gitee 授权' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByLabelText('OAuth Client Secret').getAttribute('placeholder')).toBe('请输入与此 Client ID 对应的 Client Secret')
    fireEvent.change(screen.getByLabelText('OAuth Client Secret'), { target: { value: 'my-client-secret' } })
    expect(screen.getByDisplayValue('my-client-id')).toBeTruthy()
    expect((screen.getByLabelText('OAuth Client Secret') as HTMLInputElement).value).toBe('my-client-secret')
    expect((screen.getByRole('button', { name: '使用 Gitee 授权' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('preserves unsaved OAuth form values when another setup phase replaces the OAuth view', async () => {
    let connected = false
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/gitee-ent-workbench/api/status') {
        return makeJsonResponse({ connected, user: connected ? { id: 7, login: 'alice', name: 'Alice' } : null,
          oauthExpiresAt: null, mcpTokenConfigured: true })
      }
      if (url.startsWith('/gitee-ent-workbench/api/enterprises?')) {
        return makeJsonResponse({ enterprises: [{ id: 11, name: 'Acme Corp', path: 'acme' }] })
      }
      if (url === '/gitee-ent-workbench/api/oauth/logout') return makeJsonResponse({ ok: true })
      throw new Error(`Unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const { store } = renderWorkbenchFrame(makeBridge())
    await screen.findByRole('heading', { name: '连接 Gitee 企业工作台' })
    const disclosure = screen.getByText('OAuth 回调地址与客户端配置').closest('details') as HTMLDetailsElement
    fireEvent.click(disclosure.querySelector('summary')!)
    fireEvent.change(screen.getByLabelText('OAuth Client ID'), { target: { value: 'pending-client-id' } })
    fireEvent.change(screen.getByLabelText('OAuth Client Secret'), { target: { value: 'pending-client-secret' } })

    connected = true
    await store.bootstrap()
    await screen.findByText('Acme Corp')
    await store.logout()

    await screen.findByRole('heading', { name: '连接 Gitee 企业工作台' })
    expect(screen.getByDisplayValue('pending-client-id')).toBeTruthy()
    expect((screen.getByLabelText('OAuth Client Secret') as HTMLInputElement).value).toBe('pending-client-secret')
    expect(window.localStorage.getItem('gitee-ent-workbench:state:v1') ?? '').not.toContain('pending-client-secret')
    store.dispose()
  })

  it('routes the Gitee account menu through DSH native settings and preserves other settings', async () => {
    savePersistedState({
      recentProject: { enterpriseId: 11, enterpriseName: 'Acme Corp', programId: 22, programName: 'Unified Platform' },
      bindings: { '11:22': { enterpriseId: 11, programId: 22, localRootPath: '/Users/dev/unified-platform', workspaceId: 'ws-1', updatedAt: '2026-12-11T05:00:00.000Z' } },
    })

    const calls: string[] = []
    let mcpTokenConfigured = true
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push(url)
      if (url === '/gitee-ent-workbench/api/status') return makeJsonResponse({ connected: true, user: { id: 7, login: 'rose', name: '/:rose', avatarUrl: 'https://gitee.com/assets/rose.png' }, oauthExpiresAt: '2026-12-11T07:30:00.000Z', mcpTokenConfigured })
      if (url === '/gitee-ent-workbench/api/ssh-key') return makeJsonResponse({ configured: true, publicKey: 'ssh-ed25519 AAAA fixture' })
      if (url === '/gitee-ent-workbench/api/enterprises/11/programs/22') return makeJsonResponse({ program: { id: 22, name: 'Unified Platform' }, repositories: [], overview: { issues_count: 1, features_count: 0, tasks_count: 1, bugs_count: 0 }, loadedAt: '2026-12-11T05:31:00.000Z', cached: false })
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/work-item-sessions?')) return makeJsonResponse({ bindings: [] })
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/programs/22/issues?')) return makeJsonResponse({ issues: [{ id: 501, ident: 'TASK-501', title: 'Menu action item', issue_type: { category: 'task' } }], page: 1, perPage: 20, hasMore: false, loadedAt: '2026-12-11T05:31:00.000Z', cached: false })
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/programs?')) return makeJsonResponse({ programs: [{ id: 22, name: 'Unified Platform' }] })
      if (url.startsWith('/gitee-ent-workbench/api/enterprises?')) return makeJsonResponse({ enterprises: [{ id: 11, name: 'Acme Corp' }] })
      if (url === '/gitee-ent-workbench/api/oauth/logout') return makeJsonResponse({ ok: true })
      if (url === '/gitee-ent-workbench/api/mcp-credential' && init?.method === 'POST') { mcpTokenConfigured = true; return makeJsonResponse({ configured: true }) }
      if (url === '/gitee-ent-workbench/api/mcp-credential' && init?.method === 'DELETE') { mcpTokenConfigured = false; return makeJsonResponse({ configured: false }) }
      throw new Error(`Unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const openNativeSettings = vi.fn()
    const { container, store } = renderWorkbenchFrame(makeBridge(), { showAccountLauncher: true, openNativeSettings })
    await screen.findByRole('heading', { name: 'Unified Platform' })
    const trigger = screen.getByRole('button', { name: '账号与工作台菜单' })
    expect(container.querySelector('img[src="https://gitee.com/assets/rose.png"]')).toBeTruthy()
    fireEvent.click(trigger)
    expect(await screen.findByRole('menuitem', { name: zh.accountSettings })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: /deepseek.*账号与余额/i })).toBeNull()
    expect(screen.getByRole('menuitem', { name: '切换项目' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: '切换企业' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: '退出登录' })).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: zh.accountSettings }))
    expect(openNativeSettings).toHaveBeenCalledWith('gitee-account')
    const section = await screen.findByRole('region', { name: 'Gitee账号与设置' })
    expect(within(section).getByText('@rose')).toBeTruthy()
    expect(within(section).getByText('Gitee 用户 ID · 7')).toBeTruthy()
    expect(within(section).getByPlaceholderText('粘贴 GITEE_ENT_MCP_ACCESS_TOKEN')).toBeTruthy()
    expect(within(section).queryByText(/DeepSeek/)).toBeNull()
    expect(within(section).queryByRole('button', { name: /DeepSeek/ })).toBeNull()
    const sshKeyLink = await within(section).findByRole('link', { name: zh.gitSshKeyLink })
    expect(sshKeyLink.getAttribute('href')).toBe('https://gitee.com/profile/sshkeys')
    expect(sshKeyLink.getAttribute('target')).toBe('_blank')
    expect(sshKeyLink.getAttribute('rel')).toBe('noopener noreferrer')
    expect(within(section).queryByRole('button', { name: '退出登录' })).toBeNull()
    expect(within(section).queryByRole('button', { name: '切换项目' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '打开原生模型设置' }))
    expect(openNativeSettings).toHaveBeenLastCalledWith('models')
    expect((await screen.findByRole('region', { name: '模型' })).textContent).toBe('原生设置项：models')
    store.openSettings('gitee-account')
    expect(openNativeSettings).toHaveBeenLastCalledWith('gitee-account')
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: zh.accountSettings }))
    const giteeSettings = await screen.findByRole('region', { name: 'Gitee 设置页容器' })

    fireEvent.change(within(giteeSettings).getByPlaceholderText('粘贴 GITEE_ENT_MCP_ACCESS_TOKEN'), { target: { value: 'local-test-token' } })
    fireEvent.click(within(giteeSettings).getByRole('button', { name: '保存企业令牌' }))
    await within(giteeSettings).findByText('企业令牌已配置')
    expect(calls).toContain('/gitee-ent-workbench/api/mcp-credential')

    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: '退出登录' }))
    await screen.findByRole('heading', { name: '连接 Gitee 企业工作台' })
    expect(calls).toContain('/gitee-ent-workbench/api/oauth/logout')
  })

  it('keeps one accessible DeepSeek settings entry when the native account section appears', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../src/client/features/deepseek-account/GiteeDeepSeekAccountSection.module.css'), 'utf8')
    const nav = (signedIn: boolean, label: string) => <nav>
      <button><GiteeDeepSeekAccountIcon size={16} active />{label}</button>
      <button>Gitee</button>
      {signedIn && <button><GiteeDeepSeekAccountIcon size={16} active />{label}</button>}
    </nav>
    const { rerender, container } = render(nav(false, zh.deepSeekAccountNav))
    const iconClass = container.querySelector('svg')!.getAttribute('class')!
    const style = document.createElement('style')
    style.textContent = css.replaceAll('.accountNavIcon', '.' + iconClass)
    document.head.append(style)
    onTestFinished(() => style.remove())
    for (const [signedIn, label] of [[true, zh.deepSeekAccountNav], [true, en.deepSeekAccountNav], [false, en.deepSeekAccountNav]] as const) {
      rerender(nav(signedIn, label))
      expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual([label, 'Gitee'])
    }
  })

  it('renders the plugin-owned DeepSeek account page and confirms sign-out', async () => {
    const platformProfile = { status: 'ready' as const, value: { id: 'user-7', name: 'Rose', contact: 'rose@example.com', avatarUrl: undefined } }
    const platformBalance = { status: 'ready' as const, value: [{ currency: 'CNY' as const, balance: '123.45' }], bonusWallets: [] }
    const accountView: AccountSnapshot['view'] = { status: 'credential-stored', attempt: null,
      links: { usageUrl: 'https://platform.deepseek.com/usage', topUpUrl: 'https://platform.deepseek.com/top_up' } }
    const hasRunningTasks = vi.fn(async () => false)
    const signOut = vi.fn(async () => {})
    const openDeepSeekSignIn = vi.fn()
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/gitee-ent-workbench/api/status') {
        return makeJsonResponse({ connected: true, user: { id: 7, login: 'rose', name: 'Rose' }, oauthExpiresAt: null, mcpTokenConfigured: false })
      }
      if (url.startsWith('/gitee-ent-workbench/api/enterprises?page=')) return makeJsonResponse({ enterprises: [] })
      return makeJsonResponse({ enterprises: [] })
    }))
    const openNativeSettings = vi.fn()
    renderWorkbenchFrame(makeBridge(), {
      showAccountLauncher: true,
      openNativeSettings,
      openDeepSeekSignIn,
      deepSeekAccount: { view: accountView, details: { profile: platformProfile, balance: platformBalance }, failed: false },
      deepSeekAccountOperations: { hasRunningTasks, signOut },
    })

    fireEvent.click(screen.getByRole('button', { name: '打开账号与余额' }))
    expect(openNativeSettings).toHaveBeenLastCalledWith('account')
    const accountPage = await screen.findByRole('region', { name: 'DeepSeek 账号与余额页' })
    expect(within(accountPage).getByText('Rose')).toBeTruthy()
    expect(within(accountPage).getByText('¥123.45')).toBeTruthy()
    const usage = within(accountPage).getByRole('link', { name: '查询用量' })
    const topUp = within(accountPage).getByRole('link', { name: '充值' })
    const signOutButton = within(accountPage).getByRole('button', { name: '退出登录' })
    expect(usage.getAttribute('href')).toBe(accountView.links.usageUrl)
    expect(topUp.getAttribute('href')).toBe(accountView.links.topUpUrl)
    expect(usage.getAttribute('target')).toBe('_blank')
    expect([...usage.parentElement!.children]).toEqual([usage, topUp, signOutButton])
    expect(topUp.className).toBe(usage.className)
    expect(signOutButton.className).toContain('primary')
    fireEvent.click(signOutButton)
    await screen.findByRole('dialog', { name: '退出登录' })
    expect(hasRunningTasks).toHaveBeenCalledOnce()
    fireEvent.click(within(screen.getByRole('dialog', { name: '退出登录' })).getAllByRole('button', { name: '取消' }).at(-1)!)
    expect(signOut).not.toHaveBeenCalled()

    fireEvent.click(within(accountPage).getByRole('button', { name: '退出登录' }))
    await screen.findByRole('dialog', { name: '退出登录' })
    fireEvent.click(within(screen.getByRole('dialog', { name: '退出登录' })).getAllByRole('button', { name: '退出登录' }).at(-1)!)
    await waitFor(() => { expect(signOut).toHaveBeenCalledOnce() })
  })

  it('starts the official DeepSeek sign-in flow from the plugin account page', async () => {
    const openDeepSeekSignIn = vi.fn()
    const accountView: AccountSnapshot['view'] = { status: 'signed-out', attempt: null,
      links: { usageUrl: 'https://platform.deepseek.com/usage', topUpUrl: 'https://platform.deepseek.com/top_up' } }
    renderWorkbenchFrame(makeBridge(), {
      showAccountLauncher: true,
      openDeepSeekSignIn,
      deepSeekAccount: { view: accountView, failed: false },
    })

    fireEvent.click(screen.getByRole('button', { name: '打开账号与余额' }))
    const accountPage = await screen.findByRole('region', { name: 'DeepSeek 账号与余额页' })
    fireEvent.click(within(accountPage).getByRole('button', { name: '登录' }))
    expect(openDeepSeekSignIn).toHaveBeenCalledOnce()
  })

  it('opens the DSH native Platform page from account usage and top-up links when available', async () => {
    const accountView: AccountSnapshot['view'] = { status: 'credential-stored', attempt: null,
      links: { usageUrl: 'https://platform.deepseek.com/usage', topUpUrl: 'https://platform.deepseek.com/top_up' } }
    const platformPage = vi.fn((_page: 'usage' | 'top-up', _onClose?: (reason: 'returned' | 'superseded') => void) => vi.fn())
    const props = {
      t: makeT(),
      useDeepSeekAccountPanel: (selector: (value: { view: AccountSnapshot['view']; details: AccountSnapshot['details']; failed: boolean; revision: number }) => unknown) => selector({
        view: accountView,
        details: undefined,
        failed: false,
        revision: 0,
      }),
      refreshDeepSeekAccount: async () => {},
      openDeepSeekSignIn: () => {},
      openDeepSeekPlatformPage: platformPage,
      deepSeekAccount: { hasRunningTasks: async () => false, signOut: async () => {} },
    } as never
    render(<GiteeDeepSeekAccountSection {...props} />)
    fireEvent.click(screen.getByRole('link', { name: '查询用量' }))
    expect(platformPage).toHaveBeenLastCalledWith('usage', expect.any(Function))
    fireEvent.click(screen.getByRole('link', { name: '充值' }))
    expect(platformPage).toHaveBeenLastCalledWith('top-up', expect.any(Function))
  })
})
