import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { AccountSnapshot } from '@deepseek-ai/dsh-client-ui-settings-account/client'
import {
  GiteeDeepSeekAccountIcon,
  GiteeDeepSeekAccountSection,
} from '../src/client/features/deepseek-account/GiteeDeepSeekAccountSection.tsx'
import { formatBalance } from '../src/client/formatDeepSeekBalance.ts'
import { en, zh } from '../src/client/locales.ts'
import { makeT, makeJsonResponse, makeBridge } from './fixtures/bridge.ts'
import { renderWorkbenchFrame } from './fixtures/WorkbenchFrame.tsx'

describe('gitee-ent-workbench / DeepSeek account', () => {
  it('formats DeepSeek wallet values with the Platform precision rules', () => {
    expect(formatBalance({ currency: 'CNY', balance: '0' })).toBe('¥0.00')
    expect(formatBalance({ currency: 'CNY', balance: '-0.00' })).toBe('¥0.00')
    expect(formatBalance({ currency: 'CNY', balance: '0.001' })).toBe('<¥0.01')
    expect(formatBalance({ currency: 'USD', balance: '-0.001' })).toBe('-$0.01')
    expect(formatBalance({ currency: 'CNY', balance: '1234.567' })).toBe('¥1,234.56')
    expect(formatBalance({ currency: 'CNY', balance: '-1.225' })).toBe('-¥1.23')
    expect(formatBalance({ currency: 'CNY', balance: '1e+3' })).toBe('¥1,000.00')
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
