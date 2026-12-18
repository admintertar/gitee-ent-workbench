import { request as httpRequest } from 'node:http'
import { describe, expect, it } from 'vitest'
import { boot, authorize, requestJson, localFetch } from './fixtures/host.ts'
import { MCP_TOKEN } from './fixtures/gitee.ts'

describe('Gitee Enterprise workbench Host', () => {
  it('returns distinct errors for expired OAuth and invalid enterprise MCP credentials', async () => {
    const fixture = await boot()
    try {
      const sessionCookie = await authorize(fixture)
      fixture.upstream.oauthStatus = 401
      const oauthFailure = await requestJson<{ error: { code: string } }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises`, { headers: { cookie: sessionCookie } },
      )
      expect(oauthFailure.response.status).toBe(401)
      expect(oauthFailure.value.error.code).toBe('gitee-oauth-invalid')
      expect(oauthFailure.response.headers.get('set-cookie')).toContain('Max-Age=0')
      expect(fixture.credentials.values.has('GITEE_ENT_WORKBENCH_OAUTH_SESSIONS')).toBe(false)

      fixture.upstream.oauthStatus = undefined
      const renewedSessionCookie = await authorize(fixture)
      await fixture.credentials.provider.set('GITEE_ENT_MCP_ACCESS_TOKEN', MCP_TOKEN)
      fixture.upstream.mcpStatus = 401
      const mcpFailure = await requestJson<{ error: { code: string } }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs`, { headers: { cookie: renewedSessionCookie } },
      )
      expect(mcpFailure.response.status).toBe(401)
      expect(mcpFailure.value.error.code).toBe('mcp-token-invalid')
    } finally {
      await fixture.context.fiber.dispose()
    }
  })

  it('rejects bad OAuth state, non-owner access, and invalid project identifiers', async () => {
    const fixture = await boot()
    try {
      for (const extraHeaders of [
        {},
        { origin: 'https://gitee.com' },
        { origin: 'null' },
      ] as Array<Record<string, string>>) {
        const badCallbackStatus = await new Promise<{ status: number; body: string }>((resolve, reject) => {
          const req = httpRequest(
            `${fixture.origin}/gitee-ent-workbench/oauth/callback?state=wrong&code=oauth-code-fixture`,
            { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', ...extraHeaders } },
            (res) => {
              let body = ''
              res.setEncoding('utf8')
              res.on('data', (chunk) => { body += chunk })
              res.on('end', () => {
                resolve({ status: res.statusCode ?? 0, body })
              })
            },
          )
          req.on('error', reject)
          req.end()
        })
        expect(badCallbackStatus.status).toBe(200)
        expect(badCallbackStatus.body).toContain('/?gitee-ent-workbench=oauth-failed')
      }

      const untrustedOriginCallback = await new Promise<number>((resolve, reject) => {
        const req = httpRequest(
          `${fixture.origin}/gitee-ent-workbench/oauth/callback?state=wrong&code=oauth-code-fixture`,
          { headers: { origin: 'https://example.invalid', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } },
          (res) => {
            res.resume()
            resolve(res.statusCode ?? 0)
          },
        )
        req.on('error', reject)
        req.end()
      })
      expect(untrustedOriginCallback).toBe(403)

      const crossSiteFetchCallback = await new Promise<number>((resolve, reject) => {
        const req = httpRequest(
          `${fixture.origin}/gitee-ent-workbench/oauth/callback?state=wrong&code=oauth-code-fixture`,
          { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors' } },
          (res) => {
            res.resume()
            resolve(res.statusCode ?? 0)
          },
        )
        req.on('error', reject)
        req.end()
      })
      expect(crossSiteFetchCallback).toBe(403)

      const sessionCookie = await authorize(fixture)
      const crossOriginWrite = await localFetch(`${fixture.origin}/gitee-ent-workbench/api/mcp-credential`, {
        method: 'POST',
        headers: {
          cookie: sessionCookie,
          origin: 'https://example.invalid',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ token: MCP_TOKEN }),
      })
      expect(crossOriginWrite.status).toBe(403)
      expect(fixture.credentials.values.has('GITEE_ENT_MCP_ACCESS_TOKEN')).toBe(false)

      fixture.access.owner = false
      const deniedResponse = await localFetch(`${fixture.origin}/gitee-ent-workbench/api/status`)
      expect(deniedResponse.status).toBe(403)
      expect(await deniedResponse.text()).toBe('forbidden')

      fixture.access.owner = true
      const invalid = await requestJson<{ error: { code: string } }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises/invalid/programs/22`,
        { headers: { cookie: sessionCookie } },
      )
      expect(invalid.response.status).toBe(400)
      expect(invalid.value.error.code).toBe('invalid-project-id')
    } finally {
      await fixture.context.fiber.dispose()
    }
  })
})
