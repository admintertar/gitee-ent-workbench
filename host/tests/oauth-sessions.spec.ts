import { randomBytes } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { boot, authorize, requestJson, localFetch } from './fixtures/host.ts'
import { OAUTH_TOKEN, OAUTH_REFRESH_TOKEN, REFRESHED_OAUTH_TOKEN } from './fixtures/gitee.ts'

describe('Gitee Enterprise workbench Host', () => {
  it('restores an OAuth session across Host restarts, clears expired sessions, and removes it on logout', async () => {
    const firstHost = await boot()
    const sessionCookie = await authorize(firstHost)
    const sessionCredential = 'GITEE_ENT_WORKBENCH_OAUTH_SESSIONS'
    expect(firstHost.credentials.values.has(sessionCredential)).toBe(true)
    expect(firstHost.credentials.values.get(sessionCredential)).toContain(OAUTH_TOKEN)
    await firstHost.context.fiber.dispose()

    const secondHost = await boot(firstHost.credentials)
    const restored = await requestJson<{ connected: boolean; oauthExpiresAt: string | null }>(
      `${secondHost.origin}/gitee-ent-workbench/api/status`, { headers: { cookie: sessionCookie } },
    )
    expect(restored.value.connected).toBe(true)
    expect(restored.value.oauthExpiresAt).toEqual(expect.any(String))
    expect(JSON.stringify(restored.value)).not.toContain(OAUTH_TOKEN)
    const restoredEnterprises = await requestJson<{ enterprises: Array<{ id: number }> }>(
      `${secondHost.origin}/gitee-ent-workbench/api/enterprises`, { headers: { cookie: sessionCookie } },
    )
    expect(restoredEnterprises.value.enterprises).toEqual([{ id: 11, name: 'Example Enterprise' }])
    expect(secondHost.requests.some(({ url }) => url.searchParams.get('access_token') === OAUTH_TOKEN)).toBe(true)

    const logout = await requestJson<{ ok: boolean }>(
      `${secondHost.origin}/gitee-ent-workbench/api/oauth/logout`,
      { method: 'POST', headers: { cookie: sessionCookie } },
    )
    expect(logout.value).toEqual({ ok: true })
    expect(secondHost.credentials.values.has(sessionCredential)).toBe(false)
    await secondHost.context.fiber.dispose()

    const expiringHost = await boot(secondHost.credentials)
    const expiringCookie = await authorize(expiringHost)
    const persisted = JSON.parse(expiringHost.credentials.values.get(sessionCredential)!) as {
      version: 1
      sessions: Array<{ id: string; session: { expiresAt: number } }>
    }
    await expiringHost.credentials.provider.set(sessionCredential, JSON.stringify({
      ...persisted,
      sessions: persisted.sessions.map(entry => {
        const { refreshToken: _refreshToken, expiresInMs: _expiresInMs, issuedAt: _issuedAt, ...legacySession } = entry.session
        return { ...entry, session: { ...legacySession, expiresAt: Date.now() - 1 } }
      }),
    }))
    await expiringHost.context.fiber.dispose()

    const restartedHost = await boot(expiringHost.credentials)
    const expired = await requestJson<{ connected: boolean; oauthExpiresAt: string | null }>(
      `${restartedHost.origin}/gitee-ent-workbench/api/status`, { headers: { cookie: expiringCookie } },
    )
    expect(expired.value).toEqual({
      connected: false,
      user: null,
      oauthExpiresAt: null,
      mcpTokenConfigured: false,
      oauthClientId: 'client-id-fixture',
      oauthSecretConfigured: true,
      desktop: false,
      oauthRedirectUri: `${restartedHost.callbackOrigin}/gitee-ent-workbench/oauth/callback`,
      oauthResult: null,
    })
    expect(restartedHost.credentials.values.has(sessionCredential)).toBe(false)
    await restartedHost.context.fiber.dispose()
  })

  it('refreshes OAuth sessions at half-life and persists rotated tokens without returning them', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-17T00:00:00.000Z'))
    const fixture = await boot()
    try {
      const sessionCookie = await authorize(fixture)
      const sessionCredential = 'GITEE_ENT_WORKBENCH_OAUTH_SESSIONS'
      const initial = JSON.parse(fixture.credentials.values.get(sessionCredential)!) as {
        sessions: Array<{ session: { expiresAt: number; expiresInMs: number; refreshToken?: string } }>
      }
      expect(initial.sessions[0]?.session.expiresAt).toBe(Date.now() + 86_400_000)
      expect(initial.sessions[0]?.session.expiresInMs).toBe(86_400_000)
      expect(initial.sessions[0]?.session.refreshToken).toBe(OAUTH_REFRESH_TOKEN)
      expect(fixture.credentials.values.get(sessionCredential)).not.toContain('client_secret')
      expect(fixture.requests.filter(({ url }) => url.pathname === '/oauth/token')).toHaveLength(1)
      const statusBeforeExpiry = await requestJson<{ connected: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/status`, { headers: { cookie: sessionCookie } },
      )
      expect(statusBeforeExpiry.response.headers.get('set-cookie')).toContain('Max-Age=31536000')

      await vi.advanceTimersByTimeAsync(12 * 60 * 60_000)
      expect(fixture.requests.filter(({ url }) => url.pathname === '/oauth/token')).toHaveLength(2)

      const status = await requestJson<{ connected: boolean; oauthExpiresAt: string | null }>(
        `${fixture.origin}/gitee-ent-workbench/api/status`, { headers: { cookie: sessionCookie } },
      )
      expect(status.value.connected).toBe(true)
      expect(status.value.oauthExpiresAt).toBe(new Date(Date.now() + 86_400_000).toISOString())
      const refreshedRequest = fixture.requests.find(({ url }) =>
        url.pathname === '/oauth/token' && url.searchParams.get('grant_type') === 'refresh_token',
      )
      expect(refreshedRequest?.url.searchParams.get('refresh_token')).toBe(OAUTH_REFRESH_TOKEN)

      const persisted = JSON.parse(fixture.credentials.values.get(sessionCredential)!) as {
        sessions: Array<{ session: { accessToken: string; refreshToken?: string } }>
      }
      expect(persisted.sessions[0]?.session).toMatchObject({
        accessToken: REFRESHED_OAUTH_TOKEN,
        refreshToken: `${OAUTH_REFRESH_TOKEN}-rotated`,
      })
      expect(JSON.stringify(status.value)).not.toContain(REFRESHED_OAUTH_TOKEN)

      const cookie = await requestJson<{ configured: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/status`, { headers: { cookie: sessionCookie } },
      )
      expect(cookie.value.connected).toBe(true)
    } finally {
      await fixture.context.fiber.dispose()
      vi.useRealTimers()
    }
  })

  // 每个平台都走完授权和重启恢复，避免路径分隔符导致桌面请求误走 Web 回调。
  it.each([
    {
      platform: 'macOS',
      desktopEntry: '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js',
    },
    {
      platform: 'Windows',
      desktopEntry: String.raw`C:\Program Files\DeepSeek Harness\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\index.js`,
    },
  ])('completes $platform Desktop OAuth through its loopback listener without browser cookies', async ({ desktopEntry }) => {
    const callbackPort = 20_000 + randomBytes(2).readUInt16BE(0) % 30_000
    const fixture = await boot(undefined, {
      desktopOAuthCallbackPort: callbackPort,
      oauthClientId: 'desktop-client-fixture',
      oauthClientSecret: 'desktop-secret-fixture',
    }, { desktopEntry }, {}, true)
    try {
      const initial = await requestJson<{ desktop: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/status`, { headers: { cookie: fixture.desktopCookie! } },
      )
      expect(initial.value.desktop).toBe(true)
      const start = await requestJson<{ authorizationUrl: string; redirectUri: string; desktop: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/oauth/start`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: fixture.desktopCookie! },
          body: JSON.stringify({ clientId: 'desktop-client-fixture', clientSecret: '' }),
        },
      )
      expect(start.response.status).toBe(200)
      expect(start.response.headers.get('set-cookie')).toBeNull()
      expect(start.value.desktop).toBe(true)
      expect(start.value.redirectUri).toBe(`http://127.0.0.1:${String(callbackPort)}/gitee-ent-workbench/oauth/callback`)
      const authorizationUrl = new URL(start.value.authorizationUrl)
      const state = authorizationUrl.searchParams.get('state')
      expect(state).toBeTruthy()
      expect(authorizationUrl.searchParams.get('redirect_uri')).toBe(start.value.redirectUri)
      expect(authorizationUrl.searchParams.get('client_id')).toBe('desktop-client-fixture')
      const wrongStateResponse = await localFetch(
        `${start.value.redirectUri}?state=wrong&code=oauth-code-fixture`,
        { redirect: 'manual' },
      )
      expect(await wrongStateResponse.text()).toContain('dsh://open')

      const callback = await localFetch(`${start.value.redirectUri}?state=${encodeURIComponent(state!)}&code=oauth-code-fixture`, {
        redirect: 'manual',
      })
      const landing = await callback.text()
      expect(callback.status).toBe(200)
      expect(callback.headers.get('set-cookie')).toBeNull()
      expect(landing).toContain('dsh://open')
      expect(landing).not.toContain('oauth-code-fixture')
      expect(landing).not.toContain(OAUTH_TOKEN)

      const status = await requestJson<{
        connected: boolean
        user: { login: string }
        oauthResult: string
        oauthClientId: string | null
        oauthSecretConfigured: boolean
      }>(
        `${fixture.origin}/gitee-ent-workbench/api/status`, { headers: { cookie: fixture.desktopCookie! } },
      )
      expect(status.value).toMatchObject({
        connected: true,
        user: { login: 'workbench-user' },
        oauthResult: 'success',
        oauthClientId: 'desktop-client-fixture',
        oauthSecretConfigured: true,
      })
      expect(JSON.stringify(status.value)).not.toContain('desktop-secret-fixture')
      expect(fixture.credentials.values.get('GITEE_ENT_WORKBENCH_OAUTH_SESSIONS')).toContain('\"desktop\"')
      const restoredFixture = await boot(fixture.credentials, {}, { desktopEntry }, {}, true)
      try {
        const restoredDesktopStatus = await requestJson<{ connected: boolean; user: { login: string } }>(
          `${restoredFixture.origin}/gitee-ent-workbench/api/status`, { headers: { cookie: restoredFixture.desktopCookie! } },
        )
        expect(restoredDesktopStatus.value).toMatchObject({ connected: true, user: { login: 'workbench-user' } })
      } finally {
        await restoredFixture.context.fiber.dispose()
      }
      const enterprises = await requestJson<{ enterprises: Array<{ id: number }> }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises`, { headers: { cookie: fixture.desktopCookie! } },
      )
      expect(enterprises.value.enterprises).toEqual([{ id: 11, name: 'Example Enterprise' }])

      await expect(localFetch(`${start.value.redirectUri}?state=${encodeURIComponent(state!)}&code=oauth-code-fixture`, {
        redirect: 'manual',
      })).rejects.toThrow()
      expect(fixture.requests.filter(record => record.url.pathname === '/oauth/token')).toHaveLength(1)
      const afterReplay = await requestJson<{ connected: boolean; oauthResult: string }>(
        `${fixture.origin}/gitee-ent-workbench/api/status`, { headers: { cookie: fixture.desktopCookie! } },
      )
      expect(afterReplay.value).toEqual(expect.objectContaining({ connected: true, oauthResult: 'success' }))
      const browserCookieProbe = await requestJson<{ connected: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/status`,
        { headers: { cookie: 'gitee_ent_workbench_session=desktop' } },
      )
      expect(browserCookieProbe.value.connected).toBe(false)
      const afterWrongState = await requestJson<{ connected: boolean; oauthResult: string }>(
        `${fixture.origin}/gitee-ent-workbench/api/status`, { headers: { cookie: fixture.desktopCookie! } },
      )
      expect(afterWrongState.value).toMatchObject({ connected: true, oauthResult: 'success' })
      const forgedDesktopCookieProbe = await requestJson<{ connected: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/status`,
        { headers: { cookie: `dsh-desktop-session=${randomBytes(32).toString('base64url')}` } },
      )
      expect(forgedDesktopCookieProbe.value.connected).toBe(false)

      const logout = await requestJson<{ ok: boolean }>(`${fixture.origin}/gitee-ent-workbench/api/oauth/logout`, {
        method: 'POST',
        headers: { cookie: fixture.desktopCookie! },
      })
      expect(logout.value).toEqual({ ok: true })
      expect(logout.response.headers.get('set-cookie')).toBeNull()
      const signedOut = await requestJson<{ connected: boolean }>(`${fixture.origin}/gitee-ent-workbench/api/status`, { headers: { cookie: fixture.desktopCookie! } })
      expect(signedOut.value.connected).toBe(false)
    } finally {
      await fixture.context.fiber.dispose()
    }
  })
})
