import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { loadPersistedState } from '../src/client/storage.ts'
import { PANEL_ID, OVERVIEW_PANEL_ID, REPOSITORIES_PANEL_ID, KNOWLEDGE_PANEL_ID } from '../src/client/workbenchStore.ts'
import { makeJsonResponse, makeBridge } from './fixtures/bridge.ts'
import { renderWorkbenchFrame } from './fixtures/WorkbenchFrame.tsx'

describe('gitee-ent-workbench / project setup', () => {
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
    renderWorkbenchFrame(bridge)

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
})
