import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { boot, credentialFixture, requestJson } from './fixtures/host.ts'

describe('Gitee Enterprise workbench Host', () => {
  it('persists OAuth credentials in the DSH credential store without exposing Client Secret over /api/status', async () => {
    const fixture = await boot(undefined, {
      oauthClientId: 'preconfigured-client-id',
      oauthClientSecret: 'client-secret-fixture',
    })
    try {
      const status = await requestJson<{
        oauthClientId: string | null
        oauthSecretConfigured: boolean
      }>(`${fixture.origin}/gitee-ent-workbench/api/status`)
      expect(status.value.oauthClientId).toBe('preconfigured-client-id')
      expect(status.value.oauthSecretConfigured).toBe(true)
      expect(JSON.stringify(status.value)).not.toContain('client-secret-fixture')

      const started = await requestJson<{ authorizationUrl: string }>(
        `${fixture.origin}/gitee-ent-workbench/api/oauth/start`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ clientId: '', clientSecret: '' }),
        },
      )
      expect(started.response.status).toBe(200)
      expect(new URL(started.value.authorizationUrl).searchParams.get('client_id')).toBe('preconfigured-client-id')
      expect(JSON.parse(fixture.credentials.values.get('GITEE_ENT_WORKBENCH_OAUTH_CLIENT')!)).toEqual({
        version: 1,
        clientId: 'preconfigured-client-id',
        clientSecret: 'client-secret-fixture',
      })
    } finally {
      await fixture.context.fiber.dispose()
    }
  })

  it('requires the matching Client Secret when an OAuth Client ID is changed', async () => {
    const fixture = await boot(undefined, {
      oauthClientId: 'preconfigured-client-id',
      oauthClientSecret: 'client-secret-fixture',
    })
    try {
      const changedClient = await requestJson<{ error: { code: string } }>(
        `${fixture.origin}/gitee-ent-workbench/api/oauth/start`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ clientId: 'custom-client-id', clientSecret: '' }),
        },
      )
      expect(changedClient.response.status).toBe(400)
      expect(changedClient.value.error.code).toBe('invalid-oauth-client')
      expect(JSON.parse(fixture.credentials.values.get('GITEE_ENT_WORKBENCH_OAUTH_CLIENT')!)).toEqual({
        version: 1,
        clientId: 'preconfigured-client-id',
        clientSecret: 'client-secret-fixture',
      })
    } finally {
      await fixture.context.fiber.dispose()
    }
  })

  it('shares OAuth credentials entered on Web with Desktop', async () => {
    const callbackPort = 20_000 + randomBytes(2).readUInt16BE(0) % 30_000
    const credentials = await credentialFixture()
    const webFixture = await boot(credentials)
    try {
      const startedOnWeb = await requestJson<{ authorizationUrl: string }>(
        `${webFixture.origin}/gitee-ent-workbench/api/oauth/start`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ clientId: 'shared-client-fixture', clientSecret: 'client-secret-fixture' }),
        },
      )
      expect(startedOnWeb.response.status).toBe(200)
      await webFixture.context.fiber.dispose()
      const desktopFixture = await boot(credentials, { desktopOAuthCallbackPort: callbackPort }, {}, { ELECTRON_RUN_AS_NODE: '1' }, true)
      try {
        const status = await requestJson<{ oauthClientId: string | null; oauthSecretConfigured: boolean }>(
          `${desktopFixture.origin}/gitee-ent-workbench/api/status`,
          { headers: { cookie: desktopFixture.desktopCookie! } },
        )
        expect(status.value).toMatchObject({ oauthClientId: 'shared-client-fixture', oauthSecretConfigured: true })
        const started = await requestJson<{ authorizationUrl: string }>(
          `${desktopFixture.origin}/gitee-ent-workbench/api/oauth/start`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json', cookie: desktopFixture.desktopCookie! },
            body: JSON.stringify({ clientId: '', clientSecret: '' }),
          },
        )
        expect(started.response.status).toBe(200)
        expect(new URL(started.value.authorizationUrl).searchParams.get('client_id')).toBe('shared-client-fixture')
      } finally {
        await desktopFixture.context.fiber.dispose()
      }
    } finally {
      await webFixture.context.fiber.dispose()
    }
  })

  it('imports legacy Desktop OAuth configuration into the shared credential', async () => {
    const fixture = await boot(undefined, {
      desktopOAuthClientId: 'legacy-desktop-client',
      desktopOAuthClientSecret: 'desktop-secret-fixture',
    }, {}, { ELECTRON_RUN_AS_NODE: '1' }, true)
    try {
      const status = await requestJson<{ oauthClientId: string | null; oauthSecretConfigured: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/status`,
      )
      expect(status.value).toMatchObject({ oauthClientId: 'legacy-desktop-client', oauthSecretConfigured: true })
      expect(JSON.parse(fixture.credentials.values.get('GITEE_ENT_WORKBENCH_OAUTH_CLIENT')!)).toEqual({
        version: 1,
        clientId: 'legacy-desktop-client',
        clientSecret: 'desktop-secret-fixture',
      })
    } finally {
      await fixture.context.fiber.dispose()
    }
  })
})
