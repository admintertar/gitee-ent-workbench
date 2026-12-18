import { fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { zh } from '../src/client/locales.ts'
import { savePersistedState } from '../src/client/storage.ts'
import { makeJsonResponse, makeBridge } from './fixtures/bridge.ts'
import { renderWorkbenchFrame } from './fixtures/WorkbenchFrame.tsx'

describe('gitee-ent-workbench / Gitee account', () => {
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
})
