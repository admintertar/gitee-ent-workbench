/** Gitee Enterprise workbench Host routes and Gitee MCP registration. */

import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-mcp-manager'
import z from '@deepseek-ai/schemastery'

/** Cordis function-plugin name. */
export const name = 'gitee-ent-workbench-host'
/** Host services used by the routes and Gitee MCP Server registration. */
export const inject = ['webServer', 'credentials', 'mcpManager']

/** Workbench Host configuration. */
export interface Config {
  /** Time for which a successfully loaded project's page data stays fresh, in milliseconds. */
  readonly projectCacheTtlMs: number
  /** Optional pre-configured Gitee OAuth Client ID for local workbench sessions. */
  readonly oauthClientId: string
  /** Optional pre-configured Gitee OAuth Client Secret kept exclusively on Host. */
  readonly oauthClientSecret: string
}

/** Runtime configuration for project page-data caching and optional local OAuth preset. */
export const Config: z<Partial<Config>, Config> = z.object({
  projectCacheTtlMs: z.number().step(1).min(1).max(86_400_000).default(300_000),
  oauthClientId: z.string().default(''),
  oauthClientSecret: z.string().role('secret').default(''),
})

const API_PREFIX = '/gitee-ent-workbench/api'
const CALLBACK_PATH = '/gitee-ent-workbench/oauth/callback'
const SESSION_COOKIE = 'gitee_ent_workbench_session'
const STATE_COOKIE = 'gitee_ent_workbench_oauth_state'
const GITEE_BASE = 'https://gitee.com'
const USER_API_BASE = `${GITEE_BASE}/api/v5`
const ENTERPRISE_API_BASE = 'https://api.gitee.com/enterprises'
const MCP_SERVER_NAME = 'gitee-ent-workbench'
const MCP_CREDENTIAL = credentialRef('GITEE_ENT_MCP_ACCESS_TOKEN')
const OAUTH_SESSION_CREDENTIAL = credentialRef('GITEE_ENT_WORKBENCH_OAUTH_SESSIONS')
const OAUTH_SCOPE = 'user_info enterprises projects issues notes pull_requests'
const FLOW_TTL_MS = 10 * 60_000
const DEFAULT_SESSION_TTL_MS = 2 * 60 * 60_000
const MAX_REQUEST_BYTES = 32 * 1024
const REQUEST_TIMEOUT_MS = 15_000
const USER_AGENT = 'gitee-ent-workbench/0.1'
const MCP_USER_AGENT = 'mcp-gitee-ent workbench'

interface OAuthFlow {
  readonly clientId: string
  readonly clientSecret: string
  readonly redirectUri: string
  readonly expiresAt: number
}

interface WorkbenchUser {
  readonly id: number | string
  readonly login: string
  readonly name: string | null
  readonly avatarUrl: string | null
}

interface OAuthSession {
  readonly accessToken: string
  readonly user: WorkbenchUser
  readonly expiresAt: number
}

interface PersistedOAuthSessions {
  readonly version: 1
  readonly sessions: Array<{ readonly id: string; readonly session: OAuthSession }>
}

interface ProjectData {
  readonly program: unknown
  readonly repositories: unknown
  readonly loadedAt: string
}

interface IssuePageData {
  readonly issues: unknown
  readonly page: number
  readonly perPage: number
  readonly hasMore: boolean
  readonly categoryCounts?: WorkItemCategoryCounts | undefined
  readonly loadedAt: string
}

interface WorkItemCategoryCounts {
  readonly requirement: number
  readonly task: number
  readonly bug: number
}

interface ProjectCacheEntry<T> {
  readonly expiresAt: number
  readonly value: T
}

interface ResolvedMcpCredential {
  readonly value: string
  readonly revision: number
}

interface GiteeResponse {
  readonly ok: boolean
  readonly status: number
  readonly data: unknown
}

interface ApiFailure {
  readonly status: number
  readonly code: string
  readonly message: string
}

function sendJson(response: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  })
  response.end(JSON.stringify(value))
}

function sendError(response: ServerResponse, status: number, code: string, message: string, headers: Record<string, string> = {}): void {
  sendJson(response, status, { error: { code, message } }, headers)
}

function sendMethodNotAllowed(response: ServerResponse, method: string): void {
  sendJson(response, 405, {
    error: { code: 'method-not-allowed', message: '该接口不支持此请求方法。' },
  }, { Allow: method })
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown> | null> {
  const mediaType = String(request.headers['content-type']).split(';', 1)[0]?.trim().toLowerCase()
  if (mediaType !== 'application/json') {
    request.resume()
    return null
  }

  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.byteLength
    if (size > MAX_REQUEST_BYTES) {
      request.resume()
      return null
    }
    chunks.push(chunk)
  }

  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks, size).toString('utf8'))
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    return value as Record<string, unknown>
  } catch {
    return null
  }
}

function parseCookies(header = ''): Record<string, string> {
  return Object.fromEntries(header.split(';').flatMap((part) => {
    const separator = part.indexOf('=')
    if (separator < 0) return []
    const name = part.slice(0, separator).trim()
    if (!name) return []
    return [[name, part.slice(separator + 1).trim()]]
  }))
}

function sameOriginRequest(request: IncomingMessage, origin: string, protocol: 'http:' | 'https:'): boolean {
  const requestOrigin = request.headers.origin
  if (requestOrigin === undefined) return true
  let parsedOrigin: URL
  try {
    parsedOrigin = new URL(requestOrigin)
  } catch {
    return false
  }

  const configuredOrigin = new URL(origin)
  if (parsedOrigin.protocol !== protocol || parsedOrigin.port !== configuredOrigin.port) return false
  const requestHost = parsedOrigin.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  const configuredHost = configuredOrigin.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (requestHost === configuredHost) return true

  const loopbackHosts = new Set(['localhost', '127.0.0.1', '::1'])
  return loopbackHosts.has(requestHost) && loopbackHosts.has(configuredHost)
}

function sameHostAuthority(request: IncomingMessage, origin: string, protocol: 'http:' | 'https:'): boolean {
  const hostHeader = request.headers.host
  if (typeof hostHeader !== 'string' || hostHeader.trim() === '') return false
  let parsedHost: URL
  try {
    parsedHost = new URL(`${protocol}//${hostHeader}`)
  } catch {
    return false
  }
  const configuredOrigin = new URL(origin)
  if (parsedHost.port !== configuredOrigin.port) return false
  const requestHost = parsedHost.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  const configuredHost = configuredOrigin.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (requestHost === configuredHost) return true
  const loopbackHosts = new Set(['localhost', '127.0.0.1', '::1'])
  return loopbackHosts.has(requestHost) && loopbackHosts.has(configuredHost)
}

function trustedCallbackOrigin(request: IncomingMessage, origin: string, protocol: 'http:' | 'https:'): boolean {
  const requestOrigin = request.headers.origin
  // Cross-site POST redirects from gitee.com's OAuth consent screen arrive with `Origin: https://gitee.com` or `Origin: null`.
  if (requestOrigin === undefined || requestOrigin === 'null' || requestOrigin === GITEE_BASE) return true
  return sameOriginRequest(request, origin, protocol)
}

function trustedCallbackRequest(request: IncomingMessage, origin: string, protocol: 'http:' | 'https:'): boolean {
  if (!sameHostAuthority(request, origin, protocol)) return false
  if (!trustedCallbackOrigin(request, origin, protocol)) return false
  const fetchSite = request.headers['sec-fetch-site']
  const fetchMode = request.headers['sec-fetch-mode']
  if (fetchSite === 'cross-site' && typeof fetchMode === 'string' && fetchMode !== 'navigate') {
    return false
  }
  return true
}

function setCookie(response: ServerResponse, name: string, value: string, path: string, maxAge: number, secure: boolean): void {
  response.setHeader('Set-Cookie', `${name}=${value}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${String(Math.floor(maxAge / 1000))}${secure ? '; Secure' : ''}`)
}

function clearCookie(name: string, path: string, secure: boolean): string {
  return `${name}=; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secure ? '; Secure' : ''}`
}

function safeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left)
  const rightBytes = Buffer.from(right)
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes)
}

function sendCallbackLanding(
  response: ServerResponse,
  location: '/?gitee-ent-workbench=oauth-success' | '/?gitee-ent-workbench=oauth-failed',
  cookies: string[] = [],
): void {
  // Commit a local document instead of an HTTP 303 redirect so the browser's
  // follow-up navigation to `/?gitee-ent-workbench=...` starts with `Sec-Fetch-Site: same-origin`
  // rather than retaining `cross-site` across the gitee.com redirect chain.
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta http-equiv="refresh" content="0;url=${location}">
  <title>正在返回 Gitee 工作台…</title>
</head>
<body>
  <p>正在返回 Gitee 工作台，<a href="${location}">如果未自动跳转请点击此处</a>。</p>
  <script>window.location.replace(${JSON.stringify(location)})</script>
</body>
</html>`
  response.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; base-uri 'self'",
    ...(cookies.length > 0 ? { 'Set-Cookie': cookies } : {}),
  })
  response.end(html)
}

function parseIdentifier(value: string): number | undefined {
  if (!/^\d+$/.test(value)) return undefined
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined
}

function parsePage(value: string | null, fallback: number, maximum: number): number {
  if (value === null || !/^\d+$/.test(value)) return fallback
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback
}

function listLength(payload: unknown): number {
  if (Array.isArray(payload)) return payload.length
  if (typeof payload !== 'object' || payload === null) return 0
  const record = payload as Record<string, unknown>
  if (Array.isArray(record.data)) return record.data.length
  if (Array.isArray(record.items)) return record.items.length
  if (Array.isArray(record.results)) return record.results.length
  return 0
}

function listItems(payload: unknown): readonly unknown[] {
  if (Array.isArray(payload)) return payload
  if (typeof payload !== 'object' || payload === null) return []
  const record = payload as Record<string, unknown>
  if (Array.isArray(record.data)) return record.data
  if (Array.isArray(record.items)) return record.items
  if (Array.isArray(record.results)) return record.results
  return []
}

function listTotalCount(payload: unknown): number | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined
  const record = payload as Record<string, unknown>
  const total = record.total_count ?? record.total
  const parsed = typeof total === 'number'
    ? total
    : typeof total === 'string' && /^\d+$/.test(total.trim())
      ? Number(total.trim())
      : undefined
  return parsed !== undefined && Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined
}

function issueTypeCategory(payload: unknown): keyof WorkItemCategoryCounts | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined
  const category = (payload as Record<string, unknown>).category
  if (typeof category !== 'string') return undefined
  switch (category.toLowerCase()) {
    case 'feature':
    case 'story':
    case 'requirement':
      return 'requirement'
    case 'task':
      return 'task'
    case 'bug':
    case 'defect':
      return 'bug'
    default:
      return undefined
  }
}

async function loadCategoryCounts(
  enterpriseId: number,
  programId: number,
  search: string,
  token: string,
): Promise<WorkItemCategoryCounts | undefined> {
  try {
    const types: unknown[] = []
    let page = 1
    let totalTypes: number | undefined
    const perPage = 100
    while (totalTypes === undefined || types.length < totalTypes) {
      const typeQuery = new URLSearchParams({
        program_id: String(programId),
        page: String(page),
        per_page: String(perPage),
      })
      const typePayload = await mcpEnterpriseRead(
        `/${enterpriseId}/issue_types/program_issue_types?${typeQuery}`,
        token,
      )
      const pageTypes = listItems(typePayload)
      types.push(...pageTypes)
      totalTypes = listTotalCount(typePayload) ?? totalTypes
      if (pageTypes.length < perPage || (totalTypes !== undefined && types.length >= totalTypes)) break
      page += 1
    }
    if (totalTypes !== undefined && types.length !== totalTypes) return undefined

    const counts = { requirement: 0, task: 0, bug: 0 }
    const recognizedTypes: Array<{ id: number | string; category: keyof WorkItemCategoryCounts }> = []
    for (const type of types) {
      if (typeof type !== 'object' || type === null || Array.isArray(type)) return undefined
      const record = type as Record<string, unknown>
      const id = record.id ?? record.issue_type_id
      const category = issueTypeCategory(record)
      if (category === undefined) continue
      if ((typeof id !== 'number' && typeof id !== 'string') || String(id).length === 0) return undefined
      recognizedTypes.push({ id, category })
    }
    const issueCounts = await Promise.all(recognizedTypes.map(async ({ id, category }) => {
      const issueQuery = new URLSearchParams({
        issue_type_id: String(id),
        page: '1',
        per_page: '1',
      })
      if (search) issueQuery.set('search', search)
      const payload = await mcpEnterpriseRead(
        `/${enterpriseId}/programs/${programId}/issues?${issueQuery}`,
        token,
      )
      const total = listTotalCount(payload)
      return total === undefined ? undefined : { category, total }
    }))
    if (issueCounts.some(count => count === undefined)) return undefined
    for (const count of issueCounts) {
      if (count !== undefined) counts[count.category] += count.total
    }
    return counts
  } catch {
    return undefined
  }
}

function pathSegments(pathname: string): string[] | undefined {
  if (!pathname.startsWith(`${API_PREFIX}/`)) return undefined
  return pathname.slice(API_PREFIX.length + 1).split('/').map((part) => {
    try {
      return decodeURIComponent(part)
    } catch {
      return ''
    }
  })
}

async function readGiteeResponse(response: Response): Promise<GiteeResponse> {
  if (!response.ok) return { ok: false, status: response.status, data: null }
  try {
    return { ok: true, status: response.status, data: await response.json() }
  } catch {
    return { ok: false, status: 502, data: null }
  }
}

async function giteeJson(url: URL | string, options: RequestInit = {}): Promise<GiteeResponse> {
  const response = await fetch(url, {
    ...options,
    headers: { Accept: 'application/json', 'User-Agent': USER_AGENT, ...options.headers },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    redirect: 'error',
  })
  return readGiteeResponse(response)
}

function upstreamFailure(status: number, credentialType: 'oauth' | 'mcp'): ApiFailure {
  if (status === 401 && credentialType === 'oauth') {
    return { status, code: 'gitee-oauth-invalid', message: 'Gitee OAuth 授权已失效，请重新授权。' }
  }
  if (status === 401 && credentialType === 'mcp') {
    return { status, code: 'mcp-token-invalid', message: 'Gitee 企业 MCP 令牌已失效，请重新配置。' }
  }
  if (status === 403) {
    return { status, code: 'gitee-forbidden', message: '当前 Gitee 凭证没有访问此资源的权限。' }
  }
  if (status === 404) return { status, code: 'gitee-not-found', message: 'Gitee 中没有找到该项目或工作项。' }
  if (status === 429) return { status, code: 'gitee-rate-limited', message: 'Gitee 请求过于频繁，请稍后重试。' }
  return { status: 502, code: 'gitee-unavailable', message: 'Gitee 请求失败，请稍后重试。' }
}

function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null
  } catch {
    return null
  }
}

async function getGiteeUser(accessToken: string): Promise<WorkbenchUser> {
  const endpoint = `${USER_API_BASE}/user`
  const bearer = await giteeJson(endpoint, { headers: { Authorization: `Bearer ${accessToken}` } })
  let response = bearer
  if (!bearer.ok && (bearer.status === 401 || bearer.status === 403)) {
    const url = new URL(endpoint)
    url.searchParams.set('access_token', accessToken)
    response = await giteeJson(url)
  }
  if (!response.ok) throw upstreamFailure(response.status, 'oauth')

  const user = response.data as { id?: unknown; login?: unknown; name?: unknown; avatar_url?: unknown }
  if ((typeof user.id !== 'number' && typeof user.id !== 'string') || typeof user.login !== 'string') {
    throw { status: 502, code: 'gitee-invalid-response', message: 'Gitee 返回的用户资料格式无效。' } satisfies ApiFailure
  }
  return {
    id: user.id,
    login: user.login,
    name: typeof user.name === 'string' ? user.name : null,
    avatarUrl: safeHttpUrl(user.avatar_url),
  }
}

async function exchangeOAuthCode(flow: OAuthFlow, code: string): Promise<{ accessToken: string; expiresInMs: number }> {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: flow.clientId,
    client_secret: flow.clientSecret,
    redirect_uri: flow.redirectUri,
  })
  const response = await giteeJson(`${GITEE_BASE}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  })
  if (!response.ok) throw upstreamFailure(response.status, 'oauth')
  const token = response.data as { access_token?: unknown; expires_in?: unknown }
  if (typeof token.access_token !== 'string' || token.access_token.length === 0) {
    throw { status: 502, code: 'gitee-invalid-response', message: 'Gitee 没有返回有效的 OAuth Token。' } satisfies ApiFailure
  }
  const seconds = Number(token.expires_in)
  const expiresInMs = Number.isSafeInteger(seconds) && seconds > 0
    ? Math.min(seconds * 1000, DEFAULT_SESSION_TTL_MS)
    : DEFAULT_SESSION_TTL_MS
  return { accessToken: token.access_token, expiresInMs }
}

async function getUserEnterprises(accessToken: string, page: number, perPage: number): Promise<unknown> {
  const url = new URL(`${USER_API_BASE}/user/enterprises`)
  url.searchParams.set('page', String(page))
  url.searchParams.set('per_page', String(perPage))
  url.searchParams.set('admin', 'false')
  const bearer = await giteeJson(url, { headers: { Authorization: `Bearer ${accessToken}` } })
  if (bearer.ok) return bearer.data
  if (bearer.status !== 401 && bearer.status !== 403) throw upstreamFailure(bearer.status, 'oauth')

  url.searchParams.set('access_token', accessToken)
  const queryToken = await giteeJson(url)
  if (queryToken.ok) return queryToken.data
  throw upstreamFailure(queryToken.status, 'oauth')
}

async function mcpEnterpriseRead(path: string, token: string): Promise<unknown> {
  const response = await giteeJson(`${ENTERPRISE_API_BASE}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': MCP_USER_AGENT,
    },
  })
  if (response.ok) return response.data
  throw upstreamFailure(response.status, 'mcp')
}

function requireOwner(peer: { readonly principal: { readonly kind: string } } | undefined, response: ServerResponse): boolean {
  if (peer?.principal.kind === 'owner') return true
  sendError(response, 403, 'forbidden', '需要 DSH owner 权限。')
  return false
}

function asApiFailure(error: unknown): ApiFailure {
  if (typeof error === 'object' && error !== null && 'status' in error && 'code' in error && 'message' in error) {
    const candidate = error as ApiFailure
    return { status: candidate.status, code: candidate.code, message: candidate.message }
  }
  return { status: 502, code: 'gitee-unavailable', message: 'Gitee 请求失败，请检查网络后重试。' }
}

/** Register OAuth, Gitee data, and Gitee MCP integration for the plugin lifetime. */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const flows = new Map<string, OAuthFlow>()
  const sessions = new Map<string, OAuthSession>()
  const projectCache = new Map<string, ProjectCacheEntry<ProjectData>>()
  const issueCache = new Map<string, ProjectCacheEntry<IssuePageData>>()
  const categoryCountCache = new Map<string, ProjectCacheEntry<WorkItemCategoryCounts>>()
  const categoryCountLoads = new Map<string, Promise<WorkItemCategoryCounts | undefined>>()
  // Only the newest load for a cache key may commit, so a slow response cannot overwrite a refresh.
  const projectLoads = new Map<string, object>()
  const issueLoads = new Map<string, object>()
  const secureCookie = ctx.webServer.protocol === 'https:'
  let credentialRevision = 0
  let sessionPersistence = Promise.resolve()

  const persistSessions = async (): Promise<void> => {
    const snapshot: PersistedOAuthSessions = {
      version: 1,
      sessions: Array.from(sessions, ([id, session]) => ({ id, session })),
    }
    const write = sessionPersistence.then(async () => {
      if (snapshot.sessions.length === 0) {
        await ctx.credentials.unset(OAUTH_SESSION_CREDENTIAL)
      } else {
        await ctx.credentials.set(OAUTH_SESSION_CREDENTIAL, JSON.stringify(snapshot))
      }
    })
    sessionPersistence = write.catch(() => {})
    await write
  }

  const persistedSessions = await ctx.credentials.resolve(OAUTH_SESSION_CREDENTIAL)
  let needsSessionCleanup = false
  if (persistedSessions !== undefined) {
    try {
      const value = JSON.parse(persistedSessions.value) as Partial<PersistedOAuthSessions>
      if (value.version !== 1 || !Array.isArray(value.sessions)) throw new Error('Invalid OAuth session record')
      for (const entry of value.sessions) {
        if (typeof entry?.id !== 'string' || !/^[A-Za-z0-9_-]{32,}$/.test(entry.id)) {
          needsSessionCleanup = true
          continue
        }
        const session = entry.session
        if (typeof session?.accessToken !== 'string' || session.accessToken.length === 0
          || !Number.isFinite(session.expiresAt) || typeof session.user?.login !== 'string'
          || (typeof session.user.id !== 'number' && typeof session.user.id !== 'string')) {
          needsSessionCleanup = true
          continue
        }
        if (session.expiresAt <= Date.now()) {
          needsSessionCleanup = true
          continue
        }
        sessions.set(entry.id, {
          accessToken: session.accessToken,
          expiresAt: session.expiresAt,
          user: {
            id: session.user.id,
            login: session.user.login,
            name: typeof session.user.name === 'string' ? session.user.name : null,
            avatarUrl: safeHttpUrl((session.user as { avatarUrl?: unknown }).avatarUrl),
          },
        })
      }
    } catch {
      sessions.clear()
      needsSessionCleanup = true
    }
  }
  if (needsSessionCleanup) await persistSessions()

  ctx.effect(() => ctx.mcpManager.register(MCP_SERVER_NAME, {
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@gitee/mcp-gitee-ent'],
    env: { GITEE_ENT_MCP_ACCESS_TOKEN: '${credential:GITEE_ENT_MCP_ACCESS_TOKEN}' },
    toolLoading: 'on-demand',
  }), `gitee-ent-workbench: MCP ${MCP_SERVER_NAME}`)

  const cleanupTimer = setInterval(() => {
    const now = Date.now()
    for (const [key, flow] of flows) if (flow.expiresAt <= now) flows.delete(key)
    let sessionsChanged = false
    for (const [id, session] of sessions) {
      if (session.expiresAt <= now) {
        sessions.delete(id)
        sessionsChanged = true
      }
    }
    if (sessionsChanged) void persistSessions().catch(() => {})
    for (const [key, entry] of projectCache) if (entry.expiresAt <= now) projectCache.delete(key)
    for (const [key, entry] of issueCache) if (entry.expiresAt <= now) issueCache.delete(key)
    for (const [key, entry] of categoryCountCache) if (entry.expiresAt <= now) categoryCountCache.delete(key)
  }, 60_000)
  cleanupTimer.unref()
  ctx.effect(() => () => clearInterval(cleanupTimer), 'gitee-ent-workbench: expired state cleanup')
  ctx.effect(() => ctx.on('credentials/reference-updated', (reference) => {
    if (String(reference) === String(MCP_CREDENTIAL)) {
      credentialRevision += 1
      projectCache.clear()
      issueCache.clear()
      categoryCountCache.clear()
    }
  }), 'gitee-ent-workbench: credential cache invalidation')

  const sessionOf = async (request: IncomingMessage): Promise<{ id: string; session: OAuthSession } | undefined> => {
    const id = parseCookies(request.headers.cookie)[SESSION_COOKIE]
    if (!id) return undefined
    const session = sessions.get(id)
    if (session === undefined) return undefined
    if (session.expiresAt <= Date.now()) {
      sessions.delete(id)
      await persistSessions()
      return undefined
    }
    return { id, session }
  }

  const requireSession = async (request: IncomingMessage, response: ServerResponse): Promise<OAuthSession | undefined> => {
    const found = await sessionOf(request)
    if (found !== undefined) return found.session
    sendError(response, 401, 'gitee-unauthorized', '请先使用 Gitee 授权。')
    return undefined
  }

  const requireMcpToken = async (response: ServerResponse): Promise<ResolvedMcpCredential | undefined> => {
    let revision = credentialRevision
    let configured = await ctx.credentials.resolve(MCP_CREDENTIAL)
    while (revision !== credentialRevision) {
      revision = credentialRevision
      configured = await ctx.credentials.resolve(MCP_CREDENTIAL)
    }
    if (configured !== undefined) return { value: configured.value, revision }
    sendError(response, 409, 'mcp-token-required', '请先配置 Gitee 企业 MCP 令牌。')
    return undefined
  }

  const getCategoryCounts = async (
    enterpriseId: number,
    programId: number,
    search: string,
    credential: ResolvedMcpCredential,
    forceRefresh: boolean,
  ): Promise<WorkItemCategoryCounts | undefined> => {
    const key = `${credential.revision}/${enterpriseId}/${programId}/${search}`
    const cached = categoryCountCache.get(key)
    if (!forceRefresh && cached !== undefined && cached.expiresAt > Date.now()) return cached.value
    const pending = categoryCountLoads.get(key)
    if (!forceRefresh && pending !== undefined) return pending
    const load = loadCategoryCounts(enterpriseId, programId, search, credential.value)
    categoryCountLoads.set(key, load)
    try {
      const counts = await load
      if (counts !== undefined && categoryCountLoads.get(key) === load && credentialRevision === credential.revision) {
        categoryCountCache.set(key, { value: counts, expiresAt: Date.now() + config.projectCacheTtlMs })
      }
      if (counts !== undefined) return counts
      return !forceRefresh && cached !== undefined && cached.expiresAt > Date.now() ? cached.value : undefined
    } finally {
      if (categoryCountLoads.get(key) === load) categoryCountLoads.delete(key)
    }
  }

  const callback = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    if (request.method !== 'GET') {
      sendMethodNotAllowed(response, 'GET')
      return
    }
    const origin = ctx.webServer.getOrigin()
    const requestUrl = new URL(String(request.url), origin)
    const state = requestUrl.searchParams.get('state') ?? ''
    const cookieState = parseCookies(request.headers.cookie)[STATE_COOKIE] ?? ''
    const flow = flows.get(state)
    const clearState = clearCookie(STATE_COOKIE, CALLBACK_PATH, secureCookie)

    if (!flow || flow.expiresAt <= Date.now() || !cookieState || !safeEqual(state, cookieState)) {
      if (state) flows.delete(state)
      sendCallbackLanding(response, '/?gitee-ent-workbench=oauth-failed', [clearState])
      return
    }
    flows.delete(state)

    const code = requestUrl.searchParams.get('code')
    if (!code || code.length > 4096 || requestUrl.searchParams.has('error')) {
      sendCallbackLanding(response, '/?gitee-ent-workbench=oauth-failed', [clearState])
      return
    }

    try {
      const grant = await exchangeOAuthCode(flow, code)
      const user = await getGiteeUser(grant.accessToken)
      const sessionId = randomBytes(32).toString('base64url')
      const expiresAt = Date.now() + grant.expiresInMs
      for (const [id, session] of sessions) if (session.expiresAt <= Date.now()) sessions.delete(id)
      sessions.set(sessionId, { accessToken: grant.accessToken, user, expiresAt })
      try {
        await persistSessions()
      } catch {
        sessions.delete(sessionId)
        throw new Error('Unable to persist OAuth session')
      }
      sendCallbackLanding(response, '/?gitee-ent-workbench=oauth-success', [
        clearState,
        `${SESSION_COOKIE}=${sessionId}; Path=/gitee-ent-workbench; HttpOnly; SameSite=Lax; Max-Age=${String(Math.floor(grant.expiresInMs / 1000))}${secureCookie ? '; Secure' : ''}`,
      ])
    } catch {
      sendCallbackLanding(response, '/?gitee-ent-workbench=oauth-failed', [clearState])
    }
  }

  // Top-level OAuth redirects from gitee.com arrive with `Sec-Fetch-Site: cross-site`
  // and `Sec-Fetch-Mode: navigate`, which Connection's `webserver/authorize` fence
  // otherwise rejects with 403 even on anonymous routes. Handle exact CALLBACK_PATH
  // on `webserver/request` with Host-rebinding + navigation checks and one-time state.
  ctx.effect(() => ctx.on('webserver/request', async (request, response, next) => {
    const origin = ctx.webServer.getOrigin()
    let pathname: string
    try {
      pathname = new URL(String(request.url), origin).pathname
    } catch {
      await next()
      return
    }
    if (pathname !== CALLBACK_PATH) {
      await next()
      return
    }
    if (!trustedCallbackRequest(request, origin, ctx.webServer.protocol)) {
      response.writeHead(403, { 'Cache-Control': 'no-store' })
      response.end('forbidden')
      return
    }
    await callback(request, response)
  }), `gitee-ent-workbench: navigation ${CALLBACK_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'anonymous',
    path: CALLBACK_PATH,
    handler: callback,
  }), `gitee-ent-workbench: GET ${CALLBACK_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    auth: 'required',
    path: API_PREFIX,
    handler: async (request, response, peer) => {
      if (!requireOwner(peer, response)) return
      const origin = ctx.webServer.getOrigin()
      const requestUrl = new URL(String(request.url), origin)
      const segments = pathSegments(requestUrl.pathname)
      if (segments === undefined) {
        sendError(response, 404, 'not-found', '未找到工作台接口。')
        return
      }
      if ((request.method === 'POST' || request.method === 'DELETE')
        && !sameOriginRequest(request, origin, ctx.webServer.protocol)) {
        sendError(response, 403, 'cross-origin-request', '工作台只接受同源请求。')
        return
      }

      try {
        if (request.method === 'GET' && segments.length === 1 && segments[0] === 'status') {
          const found = await sessionOf(request)
          const mcpTokenConfigured = (await ctx.credentials.describe(MCP_CREDENTIAL)).configured
          const presetClientId = config.oauthClientId?.trim() || null
          sendJson(response, 200, {
            connected: found !== undefined,
            user: found?.session.user ?? null,
            oauthExpiresAt: found === undefined ? null : new Date(found.session.expiresAt).toISOString(),
            mcpTokenConfigured,
            oauthClientId: presetClientId,
            oauthSecretConfigured: Boolean(config.oauthClientSecret),
          })
          return
        }

        if (request.method === 'POST' && segments.length === 2 && segments[0] === 'oauth' && segments[1] === 'start') {
          const body = await readJson(request)
          const bodyClientId = typeof body?.clientId === 'string' ? body.clientId.trim() : ''
          const bodyClientSecret = typeof body?.clientSecret === 'string' ? body.clientSecret : ''
          const clientId = bodyClientId || config.oauthClientId?.trim() || ''
          const clientSecret = bodyClientSecret || config.oauthClientSecret || ''
          if (!clientId || !clientSecret || clientId.length > 512 || clientSecret.length > 2048) {
            sendError(response, 400, 'invalid-oauth-client', '请填写有效的 OAuth Client ID 和 Client Secret。')
            return
          }
          for (const [key, value] of flows) if (value.expiresAt <= Date.now()) flows.delete(key)
          if (flows.size >= 8) {
            sendError(response, 429, 'oauth-flow-limit', '当前有过多未完成的授权流程，请稍后重试。')
            return
          }

          const state = randomBytes(32).toString('base64url')
          const redirectUri = new URL(CALLBACK_PATH, origin).toString()
          flows.set(state, { clientId, clientSecret, redirectUri, expiresAt: Date.now() + FLOW_TTL_MS })
          const authorizationUrl = new URL('/oauth/authorize', GITEE_BASE)
          authorizationUrl.searchParams.set('client_id', clientId)
          authorizationUrl.searchParams.set('redirect_uri', redirectUri)
          authorizationUrl.searchParams.set('response_type', 'code')
          authorizationUrl.searchParams.set('scope', OAUTH_SCOPE)
          authorizationUrl.searchParams.set('state', state)
          setCookie(response, STATE_COOKIE, state, CALLBACK_PATH, FLOW_TTL_MS, secureCookie)
          sendJson(response, 200, { authorizationUrl: authorizationUrl.toString(), redirectUri })
          return
        }

        if (request.method === 'POST' && segments.length === 2 && segments[0] === 'oauth' && segments[1] === 'logout') {
          const found = await sessionOf(request)
          if (found !== undefined) {
            sessions.delete(found.id)
            try {
              await persistSessions()
            } catch (error) {
              sessions.set(found.id, found.session)
              throw error
            }
          }
          sendJson(response, 200, { ok: true }, {
            'Set-Cookie': clearCookie(SESSION_COOKIE, '/gitee-ent-workbench', secureCookie),
          })
          return
        }

        if (request.method === 'GET' && segments.length === 1 && segments[0] === 'enterprises') {
          const session = await requireSession(request, response)
          if (session === undefined) return
          const page = parsePage(requestUrl.searchParams.get('page'), 1, Number.MAX_SAFE_INTEGER)
          const perPage = parsePage(requestUrl.searchParams.get('per_page'), 20, 100)
          const enterprises = await getUserEnterprises(session.accessToken, page, perPage)
          sendJson(response, 200, { enterprises })
          return
        }

        if (request.method === 'POST' && segments.length === 1 && segments[0] === 'mcp-credential') {
          if (await requireSession(request, response) === undefined) return
          const body = await readJson(request)
          const token = typeof body?.token === 'string' ? body.token.trim() : ''
          if (!token || token.length > 4096) {
            sendError(response, 400, 'invalid-mcp-token', '请填写有效的 Gitee 企业 MCP 令牌。')
            return
          }
          await ctx.credentials.set(MCP_CREDENTIAL, token)
          projectCache.clear()
          issueCache.clear()
          sendJson(response, 200, { configured: (await ctx.credentials.describe(MCP_CREDENTIAL)).configured })
          return
        }

        if (request.method === 'DELETE' && segments.length === 1 && segments[0] === 'mcp-credential') {
          if (await requireSession(request, response) === undefined) return
          await ctx.credentials.unset(MCP_CREDENTIAL)
          projectCache.clear()
          issueCache.clear()
          sendJson(response, 200, { configured: (await ctx.credentials.describe(MCP_CREDENTIAL)).configured })
          return
        }

        if (request.method === 'GET' && segments.length === 3 && segments[0] === 'enterprises' && segments[2] === 'programs') {
          if (await requireSession(request, response) === undefined) return
          const enterpriseId = parseIdentifier(segments[1] ?? '')
          if (enterpriseId === undefined) {
            sendError(response, 400, 'invalid-enterprise-id', 'enterpriseId 必须是正整数。')
            return
          }
          const credential = await requireMcpToken(response)
          if (credential === undefined) return
          const page = parsePage(requestUrl.searchParams.get('page'), 1, Number.MAX_SAFE_INTEGER)
          const perPage = parsePage(requestUrl.searchParams.get('per_page'), 50, 100)
          const search = requestUrl.searchParams.get('search')
          const query = new URLSearchParams({ page: String(page), per_page: String(perPage) })
          if (search !== null && search.length > 0 && search.length <= 100) query.set('search', search)
          const programs = await mcpEnterpriseRead(`/${enterpriseId}/programs?${query}`, credential.value)
          sendJson(response, 200, { programs })
          return
        }

        if (request.method === 'GET' && segments.length === 4 && segments[0] === 'enterprises' && segments[2] === 'programs') {
          const session = await requireSession(request, response)
          if (session === undefined) return
          const enterpriseId = parseIdentifier(segments[1] ?? '')
          const programId = parseIdentifier(segments[3] ?? '')
          if (enterpriseId === undefined || programId === undefined) {
            sendError(response, 400, 'invalid-project-id', 'enterpriseId 和 programId 必须是正整数。')
            return
          }
          const credential = await requireMcpToken(response)
          if (credential === undefined) return
          const cacheKey = `${enterpriseId}/${programId}`
          const cached = projectCache.get(cacheKey)
          const forceRefresh = requestUrl.searchParams.get('refresh') === 'true'
          if (!forceRefresh && cached !== undefined && cached.expiresAt > Date.now()) {
            sendJson(response, 200, { ...cached.value, cached: true })
            return
          }

          const repositoriesPath = `/${enterpriseId}/programs/${programId}/projects?page=1&per_page=100`
          const programPath = `/${enterpriseId}/programs/${programId}`
          const load = {}
          projectLoads.set(cacheKey, load)
          try {
            const [program, repositories] = await Promise.all([
              mcpEnterpriseRead(programPath, credential.value),
              mcpEnterpriseRead(repositoriesPath, credential.value),
            ])
            const value: ProjectData = { program, repositories, loadedAt: new Date().toISOString() }
            const isLatestLoad = projectLoads.get(cacheKey) === load
            if (isLatestLoad && credentialRevision === credential.revision) {
              projectCache.set(cacheKey, { value, expiresAt: Date.now() + config.projectCacheTtlMs })
            }
            const current = projectCache.get(cacheKey)
            sendJson(response, 200, !isLatestLoad && current !== undefined && current.expiresAt > Date.now()
              ? { ...current.value, cached: true }
              : { ...value, cached: false })
          } finally {
            if (projectLoads.get(cacheKey) === load) projectLoads.delete(cacheKey)
          }
          return
        }

        if (request.method === 'GET' && segments.length === 5 && segments[0] === 'enterprises'
          && segments[2] === 'programs' && segments[4] === 'issues') {
          if (await requireSession(request, response) === undefined) return
          const enterpriseId = parseIdentifier(segments[1] ?? '')
          const programId = parseIdentifier(segments[3] ?? '')
          if (enterpriseId === undefined || programId === undefined) {
            sendError(response, 400, 'invalid-project-id', 'enterpriseId 和 programId 必须是正整数。')
            return
          }
          const credential = await requireMcpToken(response)
          if (credential === undefined) return
          const page = parsePage(requestUrl.searchParams.get('page'), 1, Number.MAX_SAFE_INTEGER)
          const perPage = parsePage(requestUrl.searchParams.get('per_page'), 20, 100)
          const search = requestUrl.searchParams.get('search')?.trim() ?? ''
          if (search.length > 100) {
            sendError(response, 400, 'invalid-search', '工作项搜索词不能超过 100 个字符。')
            return
          }
          const key = `${enterpriseId}/${programId}/${page}/${perPage}/${search}`
          const cached = issueCache.get(key)
          const forceRefresh = requestUrl.searchParams.get('refresh') === 'true'
          if (!forceRefresh && cached !== undefined && cached.expiresAt > Date.now()) {
            sendJson(response, 200, { ...cached.value, cached: true })
            return
          }
          const load = {}
          issueLoads.set(key, load)
          try {
            const issueQuery = new URLSearchParams({ page: String(page), per_page: String(perPage) })
            if (search) issueQuery.set('search', search)
            const issues = await mcpEnterpriseRead(
              `/${enterpriseId}/programs/${programId}/issues?${issueQuery}`,
              credential.value,
            )
            const totalCount = listTotalCount(issues)
            const categoryCounts = await getCategoryCounts(enterpriseId, programId, search, credential, forceRefresh)
            const value: IssuePageData = {
              issues,
              page,
              perPage,
              hasMore: totalCount !== undefined
                ? page * perPage < totalCount
                : listLength(issues) >= perPage,
              ...(categoryCounts === undefined ? {} : { categoryCounts }),
              loadedAt: new Date().toISOString(),
            }
            const isLatestLoad = issueLoads.get(key) === load
            if (isLatestLoad && credentialRevision === credential.revision) {
              issueCache.set(key, { value, expiresAt: Date.now() + config.projectCacheTtlMs })
            }
            const current = issueCache.get(key)
            sendJson(response, 200, !isLatestLoad && current !== undefined && current.expiresAt > Date.now()
              ? { ...current.value, cached: true }
              : { ...value, cached: false })
          } finally {
            if (issueLoads.get(key) === load) issueLoads.delete(key)
          }
          return
        }

        if (request.method !== 'GET' && request.method !== 'POST' && request.method !== 'DELETE') {
          sendMethodNotAllowed(response, 'GET, POST, DELETE')
          return
        }
        sendError(response, 404, 'not-found', '未找到工作台接口。')
      } catch (error) {
        const failure = asApiFailure(error)
        if (failure.code === 'gitee-oauth-invalid') {
          const found = await sessionOf(request)
          if (found !== undefined) {
            sessions.delete(found.id)
            await persistSessions()
            sendError(response, failure.status, failure.code, failure.message, {
              'Set-Cookie': clearCookie(SESSION_COOKIE, '/gitee-ent-workbench', secureCookie),
            })
            return
          }
        }
        sendError(response, failure.status, failure.code, failure.message)
      }
    },
  }), `gitee-ent-workbench: ${API_PREFIX}/<api>`)
}
