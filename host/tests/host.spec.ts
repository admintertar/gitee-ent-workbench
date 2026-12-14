import { randomBytes } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import { Context } from '@deepseek-ai/cordis'
import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { afterEach, describe, expect, it, vi } from 'vitest'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import * as Host from '../src/index.ts'

interface RequestRecord {
  readonly url: URL
  readonly init: RequestInit
}

interface CredentialFixture {
  readonly provider: CredentialProvider
  readonly values: Map<string, string>
}

interface HostFixture {
  readonly context: Context
  readonly origin: string
  readonly requests: RequestRecord[]
  readonly managerEntries: Map<string, Record<string, unknown>>
  readonly access: { owner: boolean }
  readonly credentials: CredentialFixture
  readonly upstream: {
    oauthStatus: number | undefined
    mcpStatus: number | undefined
    programCalls: number
    issueCalls: number
    programHandler: ((call: number) => Promise<Response>) | undefined
    issueHandler: ((call: number) => Promise<Response>) | undefined
  }
}

const MCP_TOKEN = 'fixture-mcp-token-never-return-this'
const OAUTH_TOKEN = 'fixture-oauth-token-never-return-this'
const localFetch = globalThis.fetch

afterEach(() => {
  vi.unstubAllGlobals()
})

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((complete) => { resolve = complete })
  return { promise, resolve }
}

async function credentialFixture(): Promise<CredentialFixture> {
  const values = new Map<string, string>()
  const provider = {
    resolve: async (reference: string) => {
      const value = values.get(String(reference))
      return value === undefined ? undefined : { value, source: 'memory' }
    },
    describe: async (reference: string) => ({ configured: values.has(String(reference)), writable: true }),
    set: async (reference: string, value: string) => { values.set(String(reference), value) },
    unset: async (reference: string) => { values.delete(String(reference)) },
  } as CredentialProvider
  return { provider, values }
}

async function boot(
  existingCredentials?: CredentialFixture,
  hostConfig: Partial<Host.Config> = {},
): Promise<HostFixture> {
  const context = new Context()
  const requests: RequestRecord[] = []
  const managerEntries = new Map<string, Record<string, unknown>>()
  const access = { owner: true }
  const upstream = {
    oauthStatus: undefined as number | undefined,
    mcpStatus: undefined as number | undefined,
    programCalls: 0,
    issueCalls: 0,
    programHandler: undefined as ((call: number) => Promise<Response>) | undefined,
    issueHandler: undefined as ((call: number) => Promise<Response>) | undefined,
  }
  const credentials = existingCredentials ?? await credentialFixture()
  context.provide('credentials', credentials.provider)
  context.provide('mcpManager', {
    register: (name: string, entry: Record<string, unknown>) => {
      managerEntries.set(name, entry)
      return () => { managerEntries.delete(name) }
    },
  } as Context['mcpManager'])

  await context.plugin(WebServer, { host: '127.0.0.1', port: 0 }).await()
  const peer = {
    id: randomBytes(8).toString('hex') as PeerScope['id'],
    ctx: context,
    principal: { kind: 'owner' },
    interactions: 'none',
    signal: new AbortController().signal,
    dispose: async () => {},
  } satisfies PeerScope
  context.on('webserver/authorize', (request) => {
    const fetchSite = Array.isArray(request.headers['sec-fetch-site'])
      ? request.headers['sec-fetch-site'][0]
      : request.headers['sec-fetch-site']
    if (fetchSite === 'cross-site') return { kind: 'deny', status: 403 }
    return access.owner ? { kind: 'allow', peer } : { kind: 'deny', status: 403 }
  })

  vi.stubGlobal('fetch', vi.fn(async (input: URL | RequestInfo, init: RequestInit = {}) => {
    const url = new URL(String(input))
    requests.push({ url, init })

    if (url.pathname === '/oauth/token') {
      expect(new URLSearchParams(String(init.body)).get('client_secret')).toBe('client-secret-fixture')
      return jsonResponse({ access_token: OAUTH_TOKEN, expires_in: 3600 })
    }
    if (url.pathname === '/api/v5/user') {
      return jsonResponse({
        id: 7,
        login: 'workbench-user',
        name: 'Workbench User',
        avatar_url: 'https://gitee.com/assets/avatar-fixture.png',
      })
    }
    if (url.pathname === '/api/v5/user/enterprises') {
      if (upstream.oauthStatus !== undefined) return jsonResponse({}, upstream.oauthStatus)
      if (url.searchParams.has('access_token')) return jsonResponse([{ id: 11, name: 'Example Enterprise' }])
      return jsonResponse({}, 401)
    }
    if (url.pathname.startsWith('/enterprises/') && upstream.mcpStatus !== undefined) {
      return jsonResponse({}, upstream.mcpStatus)
    }
    if (url.pathname === '/enterprises/11/programs') return jsonResponse([{ id: 22, name: 'Example Program' }])
    if (url.pathname === '/enterprises/11/programs/22') {
      const call = ++upstream.programCalls
      return upstream.programHandler?.(call) ?? jsonResponse({ id: 22, name: 'Example Program' })
    }
    if (url.pathname === '/enterprises/11/programs/22/projects') return jsonResponse([{ id: 33, path: 'frontend' }])
    if (url.pathname === '/enterprises/11/issue_types/program_issue_types') {
      return jsonResponse({
        total_count: 5,
        data: [
          { id: 111, title: '需求', category: 'feature' },
          { id: 112, title: '任务', category: 'task' },
          { id: 113, title: 'BUG', category: 'task' },
          { id: 115, title: '优化', category: 'task' },
          { id: 114, title: '缺陷', category: 'bug' },
        ],
      })
    }
    if (url.pathname === '/enterprises/11/programs/22/issues') {
      const issueTypeId = url.searchParams.get('issue_type_id')
      if (issueTypeId !== null) {
        const totalCounts: Record<string, number> = { '111': 1, '112': 58, '113': 28, '114': 12, '115': 15 }
        return jsonResponse({ total_count: totalCounts[issueTypeId] ?? 0, data: [] })
      }
      const call = ++upstream.issueCalls
      if (upstream.issueHandler !== undefined) return upstream.issueHandler(call)
      return jsonResponse([{ id: 44, ident: 'REQ-44', title: 'Example requirement', issue_type: { category: 'requirement' } }])
    }
    throw new Error(`Unexpected Gitee URL: ${url}`)
  }))

  await context.plugin(Host, { projectCacheTtlMs: 60_000, ...hostConfig }).await()
  return { context, origin: context.webServer.getOrigin(), requests, managerEntries, access, credentials, upstream }
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<{ readonly response: Response; readonly value: T }> {
  const response = await localFetch(url, { redirect: 'manual', ...init })
  return { response, value: await response.json() as T }
}

async function authorize(fixture: HostFixture): Promise<string> {
  const start = await requestJson<{ authorizationUrl: string; redirectUri: string }>(
    `${fixture.origin}/gitee-ent-workbench/api/oauth/start`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clientId: 'client-id-fixture', clientSecret: 'client-secret-fixture' }),
    },
  )
  expect(start.response.status).toBe(200)
  expect(start.value.redirectUri).toBe(`${fixture.origin}/gitee-ent-workbench/oauth/callback`)
  const state = new URL(start.value.authorizationUrl).searchParams.get('state')
  expect(state).toBeTruthy()
  const stateCookie = start.response.headers.get('set-cookie')?.split(';', 1)[0]
  expect(stateCookie).toContain('gitee_ent_workbench_oauth_state=')

  const callback = await localFetch(`${fixture.origin}/gitee-ent-workbench/oauth/callback?state=${encodeURIComponent(state!)}&code=oauth-code-fixture`, {
    headers: { cookie: stateCookie! },
    redirect: 'manual',
  })
  expect(callback.status).toBe(200)
  expect(callback.headers.get('content-type')).toContain('text/html')
  expect(await callback.text()).toContain('/?gitee-ent-workbench=oauth-success')
  const sessionCookie = callback.headers.getSetCookie().find(cookie => cookie.startsWith('gitee_ent_workbench_session='))
  expect(sessionCookie).toBeTruthy()
  return sessionCookie!.split(';', 1)[0]!
}

describe('Gitee Enterprise workbench Host', () => {
  it('registers the MCP Server with a credential template and owns its routes for the plugin lifetime', async () => {
    const fixture = await boot()
    const entry = fixture.managerEntries.get('gitee-ent-workbench')
    expect(entry).toMatchObject({
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@gitee/mcp-gitee-ent'],
      env: { GITEE_ENT_MCP_ACCESS_TOKEN: '${credential:GITEE_ENT_MCP_ACCESS_TOKEN}' },
      toolLoading: 'on-demand',
    })
    try {
      expect(fixture.credentials.values.size).toBe(0)
    } finally {
      await fixture.context.fiber.dispose()
    }
      expect(fixture.managerEntries.has('gitee-ent-workbench')).toBe(false)
  })

  it('authorizes, saves the MCP token without returning it, loads project data, caches it, and supports refresh', async () => {
    const fixture = await boot()
    try {
      const status = await requestJson<{ connected: boolean; user: unknown; oauthExpiresAt: string | null; mcpTokenConfigured: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/status`,
      )
      expect(status.value).toEqual({
        connected: false,
        user: null,
        oauthExpiresAt: null,
        mcpTokenConfigured: false,
        oauthClientId: null,
        oauthSecretConfigured: false,
      })
      expect(status.response.headers.get('cache-control')).toBe('no-store')

      const sessionCookie = await authorize(fixture)
      const connected = await requestJson<{ connected: boolean; user: { login: string; avatarUrl: string | null }; oauthExpiresAt: string; mcpTokenConfigured: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/status`, { headers: { cookie: sessionCookie } },
      )
      expect(connected.value).toEqual({
        connected: true,
        user: {
          id: 7,
          login: 'workbench-user',
          name: 'Workbench User',
          avatarUrl: 'https://gitee.com/assets/avatar-fixture.png',
        },
        oauthExpiresAt: expect.any(String),
        mcpTokenConfigured: false,
        oauthClientId: null,
        oauthSecretConfigured: false,
      })

      const saved = await requestJson<{ configured: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/mcp-credential`,
        {
          method: 'POST',
          headers: { cookie: sessionCookie, 'content-type': 'application/json' },
          body: JSON.stringify({ token: MCP_TOKEN }),
        },
      )
      expect(saved.value).toEqual({ configured: true })
      expect(JSON.stringify(saved.value)).not.toContain(MCP_TOKEN)
      expect(fixture.credentials.values.get('GITEE_ENT_MCP_ACCESS_TOKEN')).toBe(MCP_TOKEN)

      const enterprises = await requestJson<{ enterprises: Array<{ id: number }> }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises`, { headers: { cookie: sessionCookie } },
      )
      expect(enterprises.value.enterprises).toEqual([{ id: 11, name: 'Example Enterprise' }])
      expect(JSON.stringify(enterprises.value)).not.toContain(OAUTH_TOKEN)

      const programs = await requestJson<{ programs: Array<{ id: number }> }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs`, { headers: { cookie: sessionCookie } },
      )
      expect(programs.value.programs).toEqual([{ id: 22, name: 'Example Program' }])

      const projectUrl = `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs/22`
      const firstLoad = await requestJson<{ program: { id: number }; repositories: Array<{ id: number }>; cached: boolean }>(
        projectUrl, { headers: { cookie: sessionCookie } },
      )
      expect(firstLoad.value).toMatchObject({
        program: { id: 22 },
        repositories: [{ id: 33, path: 'frontend' }],
        cached: false,
      })
      const projectFetchCount = fixture.requests.filter(record => record.url.pathname.includes('/programs/22')).length
      const cached = await requestJson<{ cached: boolean }>(projectUrl, { headers: { cookie: sessionCookie } })
      expect(cached.value.cached).toBe(true)
      expect(fixture.requests.filter(record => record.url.pathname.includes('/programs/22'))).toHaveLength(projectFetchCount)

      const refreshed = await requestJson<{ cached: boolean }>(`${projectUrl}?refresh=true`, { headers: { cookie: sessionCookie } })
      expect(refreshed.value.cached).toBe(false)
      expect(fixture.requests.filter(record => record.url.pathname.includes('/programs/22'))).toHaveLength(projectFetchCount + 2)

      const issueUrl = `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs/22/issues?page=1&per_page=20`
      const issueList = await requestJson<{
        issues: Array<{ ident: string }>
        categoryCounts: { requirement: number; task: number; bug: number }
        cached: boolean
        page: number
        hasMore: boolean
      }>(
        issueUrl, { headers: { cookie: sessionCookie } },
      )
      expect(issueList.value).toMatchObject({
        issues: [{ ident: 'REQ-44' }],
        categoryCounts: { requirement: 1, task: 101, bug: 12 },
        cached: false,
        page: 1,
        hasMore: false,
      })
      const searchedIssues = await requestJson<{ issues: Array<{ ident: string }>; hasMore: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs/22/issues?page=1&per_page=20&search=REQ-44`,
        { headers: { cookie: sessionCookie } },
      )
      expect(searchedIssues.value).toMatchObject({ issues: [{ ident: 'REQ-44' }], hasMore: false })
      expect(fixture.requests.findLast(record => record.url.pathname.endsWith('/issues')
        && !record.url.searchParams.has('issue_type_id')
        && record.url.searchParams.get('search') === 'REQ-44')).toBeDefined()
      const cachedIssues = await requestJson<{ cached: boolean }>(issueUrl, { headers: { cookie: sessionCookie } })
      expect(cachedIssues.value.cached).toBe(true)

      fixture.upstream.issueHandler = async () => jsonResponse({
        total_count: 41,
        data: [{ id: 45, ident: 'TASK-45', title: 'Paginated task' }],
      })
      const countedIssues = await requestJson<{
        issues: { total_count: number; data: Array<{ ident: string }> }
        perPage: number
        hasMore: boolean
        categoryCounts: { requirement: number; task: number; bug: number }
      }>(`${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs/22/issues?page=1&per_page=20&search=COUNT`, {
        headers: { cookie: sessionCookie },
      })
      expect(countedIssues.value).toMatchObject({
        issues: { total_count: 41, data: [{ ident: 'TASK-45' }] },
        perPage: 20,
        hasMore: true,
        categoryCounts: { requirement: 1, task: 101, bug: 12 },
      })
      expect(fixture.requests.findLast(record => record.url.pathname.endsWith('/issues')
        && record.url.searchParams.has('issue_type_id'))?.url.searchParams.get('per_page')).toBe('1')
      expect(fixture.requests.findLast(record => record.url.pathname.endsWith('/issues')
        && record.url.searchParams.has('issue_type_id'))?.url.searchParams.get('search')).toBe('COUNT')

      const deleted = await requestJson<{ configured: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/mcp-credential`,
        { method: 'DELETE', headers: { cookie: sessionCookie } },
      )
      expect(deleted.value).toEqual({ configured: false })
      expect(fixture.credentials.values.has('GITEE_ENT_MCP_ACCESS_TOKEN')).toBe(false)
      const cacheCountBeforeRotation = fixture.requests.filter(record => record.url.pathname === '/enterprises/11/programs/22/projects').length
      await fixture.credentials.provider.set('GITEE_ENT_MCP_ACCESS_TOKEN', `${MCP_TOKEN}-rotated`)
      fixture.context.emit('credentials/reference-updated', 'GITEE_ENT_MCP_ACCESS_TOKEN' as never)
      const afterCredentialRotation = await requestJson<{ cached: boolean }>(
        projectUrl, { headers: { cookie: sessionCookie } },
      )
      expect(afterCredentialRotation.value.cached).toBe(false)
      expect(fixture.requests.filter(record => record.url.pathname === '/enterprises/11/programs/22/projects'))
        .toHaveLength(cacheCountBeforeRotation + 1)

      const logout = await requestJson<{ ok: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/oauth/logout`,
        { method: 'POST', headers: { cookie: sessionCookie } },
      )
      expect(logout.value).toEqual({ ok: true })
      expect(logout.response.headers.get('set-cookie')).toContain('Max-Age=0')
      const signedOut = await requestJson<{ connected: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/status`, { headers: { cookie: sessionCookie } },
      )
      expect(signedOut.value.connected).toBe(false)
    } finally {
      await fixture.context.fiber.dispose()
    }
  })

  it('keeps refreshed project and issue data when older concurrent loads finish later', async () => {
    const fixture = await boot()
    try {
      const sessionCookie = await authorize(fixture)
      await fixture.credentials.provider.set('GITEE_ENT_MCP_ACCESS_TOKEN', MCP_TOKEN)
      const headers = { cookie: sessionCookie }

      const firstProgramStarted = deferred<void>()
      const firstProgramResponse = deferred<Response>()
      fixture.upstream.programHandler = (call) => {
        if (call === 1) {
          firstProgramStarted.resolve()
          return firstProgramResponse.promise
        }
        return Promise.resolve(jsonResponse({ id: 22, name: 'Refreshed Program' }))
      }

      const projectUrl = `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs/22`
      const olderProjectLoad = requestJson<{ program: { name: string }; cached: boolean }>(projectUrl, { headers })
      await firstProgramStarted.promise
      const refreshedProject = await requestJson<{ program: { name: string }; cached: boolean }>(
        `${projectUrl}?refresh=true`, { headers },
      )
      expect(refreshedProject.value.program.name).toBe('Refreshed Program')

      firstProgramResponse.resolve(jsonResponse({ id: 22, name: 'Older Program' }))
      const lateProjectResponse = await olderProjectLoad
      expect(lateProjectResponse.value).toEqual({
        program: { id: 22, name: 'Refreshed Program' },
        repositories: [{ id: 33, path: 'frontend' }],
        loadedAt: expect.any(String),
        cached: true,
      })
      const cachedProject = await requestJson<{ program: { name: string }; cached: boolean }>(projectUrl, { headers })
      expect(cachedProject.value).toMatchObject({ program: { name: 'Refreshed Program' }, cached: true })
      expect(fixture.upstream.programCalls).toBe(2)

      const firstIssueStarted = deferred<void>()
      const firstIssueResponse = deferred<Response>()
      fixture.upstream.issueHandler = (call) => {
        if (call === 1) {
          firstIssueStarted.resolve()
          return firstIssueResponse.promise
        }
        return Promise.resolve(jsonResponse([{ id: 45, ident: 'REQ-45', title: 'Refreshed requirement' }]))
      }

      const issueUrl = `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs/22/issues?page=1&per_page=20`
      const olderIssueLoad = requestJson<{ issues: Array<{ title: string }>; cached: boolean }>(issueUrl, { headers })
      await firstIssueStarted.promise
      const refreshedIssues = await requestJson<{ issues: Array<{ title: string }>; cached: boolean }>(
        `${issueUrl}&refresh=true`, { headers },
      )
      expect(refreshedIssues.value.issues[0]?.title).toBe('Refreshed requirement')

      firstIssueResponse.resolve(jsonResponse([{ id: 44, ident: 'REQ-44', title: 'Older requirement' }]))
      const lateIssueResponse = await olderIssueLoad
      expect(lateIssueResponse.value).toEqual({
        issues: [{ id: 45, ident: 'REQ-45', title: 'Refreshed requirement' }],
        page: 1,
        perPage: 20,
        hasMore: false,
        categoryCounts: { requirement: 1, task: 101, bug: 12 },
        loadedAt: expect.any(String),
        cached: true,
      })
      const cachedIssues = await requestJson<{ issues: Array<{ title: string }>; cached: boolean }>(issueUrl, { headers })
      expect(cachedIssues.value).toMatchObject({ issues: [{ title: 'Refreshed requirement' }], cached: true })
      expect(fixture.upstream.issueCalls).toBe(2)
    } finally {
      await fixture.context.fiber.dispose()
    }
  })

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
      sessions: persisted.sessions.map(entry => ({ ...entry, session: { ...entry.session, expiresAt: Date.now() - 1 } })),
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
      oauthClientId: null,
      oauthSecretConfigured: false,
    })
    expect(restartedHost.credentials.values.has(sessionCredential)).toBe(false)
    await restartedHost.context.fiber.dispose()
  })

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

  it('uses Host-preconfigured OAuth defaults without exposing clientSecret over /api/status', async () => {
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
    } finally {
      await fixture.context.fiber.dispose()
    }
  })
})
