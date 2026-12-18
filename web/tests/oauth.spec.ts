import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { loadPersistedState } from '../src/client/storage.ts'
import { makeJsonResponse, makeBridge } from './fixtures/bridge.ts'
import { renderWorkbenchFrame } from './fixtures/WorkbenchFrame.tsx'

describe('gitee-ent-workbench / OAuth setup', () => {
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
})
