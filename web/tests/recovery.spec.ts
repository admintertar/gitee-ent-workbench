import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SessionListState, SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId, WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { en } from '../src/client/locales.ts'
import { loadPersistedState, savePersistedState } from '../src/client/storage.ts'
import { AUTO_REFRESH_INTERVAL_MS } from '../src/client/workbenchStore.ts'
import { makeJsonResponse, makeBridge } from './fixtures/bridge.ts'
import { renderWorkbenchFrame } from './fixtures/WorkbenchFrame.tsx'

describe('gitee-ent-workbench / project recovery', () => {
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
})
