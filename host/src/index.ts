/** Gitee Enterprise workbench Host routes and Gitee MCP registration. */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-mcp-manager'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-llm'
import { defineTool, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-session-projection'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { configureRepositorySshAgent, ensureRepository, inspectRepository, normalizeRepositoryPath } from './repository-git.ts'
import type { RepositoryState } from './repository-git.ts'
import { createGiteeSshKey, readGiteeSshKey, startGiteeSshAgent } from './ssh-key.ts'
import z from '@deepseek-ai/schemastery'
import { workItemSessionDomain, workItemSessionKey, workItemSessionSummarySchema } from './work-item-sessions.ts'
import { MAX_WORK_ITEM_CONTEXT_BYTES, createWorkItemContextPreStep, workItemContextProjection } from './work-item-context.ts'

/** Cordis function-plugin name. */
export const name = 'gitee-ent-workbench'
/** Host services used by the routes and Gitee MCP Server registration. */
export const inject = ['webServer', 'credentials', 'mcpManager', 'storageDomain', 'sessionController', 'agents', 'sessionProjections', 'workspaceRegistry', 'tools', 'connection.authentication']

/** Workbench Host configuration. */
export interface Config {
  /** Legacy OAuth defaults imported into the shared Host credential on activation. */
  readonly oauthClientId: string
  /** Legacy OAuth defaults imported into the shared Host credential on activation. */
  readonly oauthClientSecret: string
  /** Legacy Desktop default imported into the shared Host credential on activation. */
  readonly desktopOAuthClientId: string
  /** Legacy Desktop default imported into the shared Host credential on activation. */
  readonly desktopOAuthClientSecret: string
  /** Fixed loopback port shared by local Web and Desktop OAuth callbacks. */
  readonly desktopOAuthCallbackPort: number
}

/** Runtime configuration for optional local OAuth credentials. */
export const Config: z<Partial<Config>, Config> = z.object({
  oauthClientId: z.string().default(''),
  oauthClientSecret: z.string().role('secret').default(''),
  desktopOAuthClientId: z.string().default(''),
  desktopOAuthClientSecret: z.string().role('secret').default(''),
  desktopOAuthCallbackPort: z.number().step(1).min(1024).max(65535).default(17878),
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
const OAUTH_CLIENT_CREDENTIAL = credentialRef('GITEE_ENT_WORKBENCH_OAUTH_CLIENT')
const OAUTH_CLIENT_ID_ENV = 'GITEE_ENT_WORKBENCH_OAUTH_CLIENT_ID'
const OAUTH_CLIENT_SECRET_ENV = 'GITEE_ENT_WORKBENCH_OAUTH_CLIENT_SECRET'
const OAUTH_SESSION_CREDENTIAL = credentialRef('GITEE_ENT_WORKBENCH_OAUTH_SESSIONS')
const OAUTH_SCOPE = 'user_info enterprises projects issues notes pull_requests'
const FLOW_TTL_MS = 10 * 60_000
const DEFAULT_OAUTH_TOKEN_TTL_MS = 24 * 60 * 60_000
const WEB_SESSION_COOKIE_TTL_SECONDS = 365 * 24 * 60 * 60
/** Expired inactive composers must not leak work-item context into later blank-session use. */
export const WORK_ITEM_DRAFT_TTL_MS = 30 * 60_000
/** Expire orphaned drafts promptly while allowing active composers to renew their leases. */
export const WORK_ITEM_DRAFT_CLEANUP_INTERVAL_MS = 60_000
const MAX_REQUEST_BYTES = 32 * 1024
const REQUEST_TIMEOUT_MS = 15_000
const USER_AGENT = 'gitee-ent-workbench/0.1'
const MCP_USER_AGENT = 'mcp-gitee-ent workbench'
const DESKTOP_COMPLETE_URI = 'dsh://open'

interface OAuthFlow {
  readonly state: string
  readonly clientId: string
  readonly clientSecret: string
  readonly redirectUri: string
  readonly returnOrigin: string
  readonly expiresAt: number
  readonly desktop: boolean
}

interface WorkbenchUser {
  readonly id: number | string
  readonly login: string
  readonly name: string | null
  readonly avatarUrl: string | null
}

interface OAuthSession {
  readonly accessToken: string
  readonly refreshToken?: string
  readonly user: WorkbenchUser
  readonly expiresAt: number
  readonly expiresInMs?: number
  readonly issuedAt?: number
  readonly desktop?: boolean
}

interface OAuthClientCredentials {
  readonly version: 1
  readonly clientId?: string
  readonly clientSecret?: string
}

function parseOAuthClientCredentials(value: string | undefined): OAuthClientCredentials {
  if (value === undefined) return { version: 1 }
  try {
    const parsed = JSON.parse(value) as Partial<OAuthClientCredentials>
    if (parsed.version !== 1) return { version: 1 }
    return {
      version: 1,
      ...(typeof parsed.clientId === 'string' && parsed.clientId.trim() ? { clientId: parsed.clientId.trim() } : {}),
      ...(typeof parsed.clientSecret === 'string' && parsed.clientSecret ? { clientSecret: parsed.clientSecret } : {}),
    }
  } catch {
    return { version: 1 }
  }
}

interface PersistedOAuthSessions {
  readonly version: 1
  readonly sessions: Array<{ readonly id: string; readonly session: OAuthSession }>
}

interface ProjectData {
  readonly program: unknown
  readonly repositories: unknown
  readonly overview: unknown
  readonly loadedAt: string
}

interface IssuePageData {
  readonly issues: unknown
  readonly page: number
  readonly perPage: number
  readonly hasMore: boolean
  readonly loadedAt: string
}

interface ResolvedMcpCredential {
  readonly value: string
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

/** Local Web profiles and Desktop share this callback origin. */
function isLoopbackOrigin(origin: string): boolean {
  try {
    return new Set(['localhost', '127.0.0.1', '::1']).has(new URL(origin).hostname.replace(/^\[|\]$/g, '').toLowerCase())
  } catch {
    return false
  }
}

/** Normalize local Web return URLs to the same host that owns the callback cookies. */
function normalizeLoopbackOrigin(origin: string): string {
  const url = new URL(origin)
  if (isLoopbackOrigin(origin)) url.hostname = '127.0.0.1'
  return url.origin
}

/** The WebServer itself can serve the shared callback when it owns the callback port. */
function webServerOwnsSharedCallback(origin: string, sharedCallbackOrigin: string): boolean {
  try {
    return isLoopbackOrigin(origin)
      && new URL(origin).protocol === 'http:'
      && normalizeLoopbackOrigin(origin) === sharedCallbackOrigin
  } catch {
    return false
  }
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
  desktop = false,
  webOrigin = '',
): void {
  // Commit a local Web document instead of an HTTP 303 redirect so its follow-up
  // navigation starts with `Sec-Fetch-Site: same-origin` rather than retaining
  // `cross-site` across the gitee.com redirect chain.
  const succeeded = location.endsWith('oauth-success')
  const destination = desktop ? DESKTOP_COMPLETE_URI : new URL(location, webOrigin).toString()
  const navigation = desktop ? '' : `<meta http-equiv="refresh" content="0;url=${destination}">`
  const returnLink = desktop ? '点击返回 DSH 桌面端' : '如果未自动跳转请点击此处'
  const title = desktop
    ? succeeded ? '正在返回 DSH 桌面端…' : 'Gitee 授权未完成'
    : '正在返回 Gitee 工作台…'
  const message = desktop ? succeeded ? '授权已完成' : '授权未能完成' : '正在返回 Gitee 工作台'
  const redirectScript = desktop ? '' : `<script>window.location.replace(${JSON.stringify(destination)})</script>`
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  ${navigation}
  <title>${title}</title>
</head>
<body>
  <p>${message}，<a href="${destination}">${returnLink}</a>。</p>
  ${redirectScript}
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

function copyAllowedQuery(source: URLSearchParams, allowed: readonly string[]): URLSearchParams {
  const query = new URLSearchParams()
  for (const key of allowed) {
    for (const value of source.getAll(key)) query.append(key, value)
  }
  return query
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

function listRecords(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload
  if (typeof payload !== 'object' || payload === null) return []
  const record = payload as Record<string, unknown>
  for (const key of ['data', 'items', 'results']) {
    if (Array.isArray(record[key])) return record[key] as unknown[]
  }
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

function tokenLifetime(value: unknown): number {
  const seconds = Number(value)
  const milliseconds = seconds * 1000
  return Number.isSafeInteger(seconds) && seconds > 0 && Number.isSafeInteger(milliseconds)
    ? milliseconds
    : DEFAULT_OAUTH_TOKEN_TTL_MS
}

async function exchangeOAuthCode(flow: OAuthFlow, code: string): Promise<{ accessToken: string; refreshToken?: string; expiresInMs: number; issuedAt: number }> {
  const requestedAt = Date.now()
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
  const token = response.data as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown }
  if (typeof token.access_token !== 'string' || token.access_token.length === 0) {
    throw { status: 502, code: 'gitee-invalid-response', message: 'Gitee 没有返回有效的 OAuth Token。' } satisfies ApiFailure
  }
  return {
    accessToken: token.access_token,
    ...(typeof token.refresh_token === 'string' && token.refresh_token.length > 0 ? { refreshToken: token.refresh_token } : {}),
    expiresInMs: tokenLifetime(token.expires_in),
    issuedAt: requestedAt,
  }
}

async function refreshOAuthToken(refreshToken: string): Promise<{ accessToken: string; refreshToken?: string; expiresInMs: number; issuedAt: number } | undefined> {
  const requestedAt = Date.now()
  const url = new URL(`${GITEE_BASE}/oauth/token`)
  url.searchParams.set('grant_type', 'refresh_token')
  url.searchParams.set('refresh_token', refreshToken)
  const response = await giteeJson(url, {
    method: 'POST',
  })
  if (!response.ok) return undefined
  const token = response.data as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown }
  if (typeof token.access_token !== 'string' || token.access_token.length === 0) return undefined
  return {
    accessToken: token.access_token,
    ...(typeof token.refresh_token === 'string' && token.refresh_token.length > 0 ? { refreshToken: token.refresh_token } : {}),
    expiresInMs: tokenLifetime(token.expires_in),
    issuedAt: requestedAt,
  }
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
  let activeSshAgent: Awaited<ReturnType<typeof startGiteeSshAgent>> | undefined
  let sshAgentRefresh: Promise<void> = Promise.resolve()
  const stopSshAgent = async (): Promise<void> => {
    if (activeSshAgent === undefined) return
    await activeSshAgent.close()
    activeSshAgent = undefined
  }
  const storageDomain = (ctx as Context & {
    storageDomain: { open(spec: typeof workItemSessionDomain): Promise<Domain<typeof workItemSessionDomain>> }
  }).storageDomain
  const sessionBindings = await storageDomain.open(workItemSessionDomain)
  ctx.effect(() => () => { void sessionBindings.close() }, 'gitee-ent-workbench: work item session bindings')
  const bindings = sessionBindings.table('bindings')
  const refreshSshAgent = (): Promise<void> => {
    const operation = sshAgentRefresh.then(async () => {
      const key = await readGiteeSshKey(ctx)
      if (key === undefined) {
        await stopSshAgent()
        return
      }
      await stopSshAgent()
      activeSshAgent = await startGiteeSshAgent(key)
    })
    sshAgentRefresh = operation.catch(() => {})
    return operation
  }
  try {
    await refreshSshAgent()
  } catch (error) {
    ctx.logger.warn('Gitee SSH agent initialization failed, continuing without SSH integration: %s', String(error))
  }
  ctx.effect(() => () => { void stopSshAgent() }, 'gitee-ent-workbench: SSH agent')
  ctx.on('credentials/record-updated', (key: string) => {
    if (key === 'gitee-ent-workbench/ssh-key') void refreshSshAgent().catch(error => ctx.logger.warn('Gitee SSH agent update failed: %s', String(error)))
  })
  const shellEnv = ctx.get('shellEnv') as {
    register: (contributor: {
      readonly name: string
      readonly variables: Readonly<Record<string, { readonly description: string }>>
      readonly resolve: (execution: import('@deepseek-ai/dsh-tools').ToolExecution) => Readonly<Record<string, string>>
    }) => () => void
    registerTrusted?: (contributor: {
      readonly name: string
      readonly resolve: (execution: import('@deepseek-ai/dsh-tools').ToolExecution) => Readonly<Record<string, string>>
    }) => () => void
  } | undefined
  const disposeShellEnv = shellEnv?.register({
    name: 'gitee-ent-workbench-ssh-agent',
    variables: {
      DSH_GITEE_SSH_AUTH_SOCK: { description: 'Gitee SSH agent socket available to sessions bound to Gitee work items.' },
    },
    resolve: execution => {
      if (execution.agent === undefined || activeSshAgent === undefined) return {}
      const binding = [...bindings.keys()].map(key => bindings.get(key))
        .find(candidate => candidate !== undefined && candidate.sessionId === execution.agent?.session.id && candidate.active !== false)
      return binding === undefined ? {} : { DSH_GITEE_SSH_AUTH_SOCK: activeSshAgent.socketPath }
    },
  })
  if (disposeShellEnv !== undefined) ctx.effect(() => disposeShellEnv, 'gitee-ent-workbench: SSH agent environment')
  const disposeTrustedAgentEnv = shellEnv?.registerTrusted?.({
    name: 'gitee-ent-workbench-ssh-agent',
    resolve: execution => {
      if (execution.agent === undefined || activeSshAgent === undefined) return {}
      const binding = [...bindings.keys()].map(key => bindings.get(key))
        .find(candidate => candidate !== undefined && candidate.sessionId === execution.agent?.session.id && candidate.active !== false)
      return binding === undefined ? {} : { SSH_AUTH_SOCK: activeSshAgent.socketPath }
    },
  })
  if (disposeTrustedAgentEnv !== undefined) ctx.effect(() => disposeTrustedAgentEnv, 'gitee-ent-workbench: private SSH agent environment')
  const workItemContextProjectionHandle = await ctx.sessionProjections.register(workItemContextProjection)
  ctx.effect(() => () => { void workItemContextProjectionHandle.dispose() }, 'gitee-ent-workbench: work item reminder projection')
  const workItemSessionQueues = new Map<string, Promise<void>>()
  const workItemIdentityQueues = new Map<string, Promise<void>>()
  const acquireQueue = async (queues: Map<string, Promise<void>>, key: string): Promise<() => void> => {
    const previous = queues.get(key) ?? Promise.resolve()
    let release!: () => void
    const queued = new Promise<void>((resolve) => { release = resolve })
    const chain = previous.then(() => queued)
    queues.set(key, chain)
    await previous
    return () => {
      release()
      if (queues.get(key) === chain) queues.delete(key)
    }
  }
  const isExpiredDraft = (record: { readonly active?: boolean; readonly updatedAt: string }, now = Date.now()): boolean =>
    record.active === false && now - Date.parse(record.updatedAt) >= WORK_ITEM_DRAFT_TTL_MS
  const cleanupExpiredDrafts = async (): Promise<void> => {
    const now = Date.now()
    const candidates = [...bindings.keys()].flatMap(key => {
      const record = bindings.get(key)
      return record !== undefined && isExpiredDraft(record, now) ? [{ key, record }] : []
    })
    for (const { key, record } of candidates) {
      const release = await acquireQueue(workItemSessionQueues, record.sessionId)
      try {
        const current = bindings.get(key)
        if (current?.active === false
          && current.updatedAt === record.updatedAt
          && current.draftId === record.draftId
          && isExpiredDraft(current)) {
          await bindings.delete(key)
        }
      } finally {
        release()
      }
    }
  }
  await cleanupExpiredDrafts()
  const draftCleanupTimer = setInterval(() => {
    void cleanupExpiredDrafts().catch(error => {
      console.error('Gitee work item draft cleanup failed:', error)
    })
  }, WORK_ITEM_DRAFT_CLEANUP_INTERVAL_MS)
  draftCleanupTimer.unref()
  ctx.effect(() => () => clearInterval(draftCleanupTimer), 'gitee-ent-workbench: work item draft leases')
  ctx.on('agent/pre-step', createWorkItemContextPreStep({
    getBinding: sessionId => {
      const records = [...bindings.keys()]
        .map(key => bindings.get(key))
        .filter((binding): binding is NonNullable<typeof binding> => binding?.sessionId === sessionId)
        .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
      const record = records.find(binding => binding.active !== false)
        ?? records.find(binding => binding.active === false && Date.now() - Date.parse(binding.updatedAt) < WORK_ITEM_DRAFT_TTL_MS)
      return record
    },
    projectionState: agent => workItemContextProjectionHandle.stateOf(agent.session),
    prepareRepositories: async (agent, record, signal) => {
      const workspace = ctx.workspaceRegistry.list().find(entry => entry.sessionIds.includes(agent.session.id))
      const root = workspace?.path ?? agent.session.header.cwd
      if (root === undefined) return { paths: [], error: '当前会话没有有效的本地工作区路径。' }
      const states: RepositoryState[] = []
      const sshKey = await readGiteeSshKey(ctx)
      for (const fullPath of record.repositoryPaths) {
          signal.throwIfAborted()
        const state = await inspectRepository(root, fullPath)
        if (sshKey !== undefined && activeSshAgent !== undefined && state.status === 'ready') {
          await configureRepositorySshAgent(state, activeSshAgent!.socketPath)
        }
        states.push(state)
      }
      if (states.every(state => state.status === 'ready')) {
        return { paths: states.map(state => state.fullPath + ' → ' + state.path + '（已就绪）') }
      }
      const cloned: RepositoryState[] = []
      try {
        for (const state of states) {
          signal.throwIfAborted()
          if (state.status === 'conflict') {
            return { paths: [state.fullPath + ' → ' + state.path + '（目录冲突）'], error: '本地路径已有其他内容，插件没有覆盖。请检查该目录后再运行代码工作。' }
          }
          const ready = state.status === 'ready' ? state : await ensureRepository(root, state.fullPath, signal, sshKey ? activeSshAgent?.socketPath : undefined)
          if (sshKey !== undefined && activeSshAgent !== undefined && ready.status !== 'conflict') {
            await configureRepositorySshAgent(ready, activeSshAgent.socketPath)
          }
          cloned.push(ready)
        }
      } catch {
        if (signal.aborted) throw signal.reason
        return { paths: cloned.map(state => state.fullPath + ' → ' + state.path), error: '克隆 Gitee 仓库失败。请检查本机 Git、SSH 公钥和 Gitee 仓库访问权限。' }
      }
      return { paths: cloned.map(state => state.fullPath + ' → ' + state.path + '（' + (state.status === 'cloned' ? '已克隆' : '已就绪') + '）') }
    },
  }))
  ctx.tools.register(defineTool({
    name: 'ensure_work_item_repositories',
    description: 'Check linked repositories for the current Gitee work-item session and clone any missing repositories over SSH into the current DSH Workspace repo/ directory. When the Gitee SSH key is configured, linked repository Git operations use that Host-managed identity. Reuse matching checkouts and report conflicts. Never ask for or use OAuth or MCP API tokens as Git credentials. Report SSH setup problems to the user.',
    parameters: {},
    output: {
      schema: {
        type: 'object', additionalProperties: false, properties: {
          repositories: { type: 'array', required: true, items: {
            type: 'object', additionalProperties: false, properties: {
              fullPath: { type: 'string', required: true }, path: { type: 'string', required: true },
              status: { type: 'string', required: true, enum: ['missing', 'ready', 'cloned', 'conflict'] },
            },
          } },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value.repositories) }],
    },
    async execute(_args, exec) {
      if (exec.agent === undefined) throw new ToolContextUnavailableError('当前工具需要工作项 Agent 会话。')
      const record = [...bindings.keys()]
        .map(key => bindings.get(key))
        .find(binding => binding !== undefined && binding.sessionId === exec.agent?.session.id && binding.active !== false)
      if (record === undefined || !record.repositoryPaths?.length) return { repositories: [] }
      const workspace = ctx.workspaceRegistry.list().find(entry => entry.sessionIds.includes(exec.agent!.session.id))
      const root = workspace?.path ?? exec.agent.session.header.cwd
      if (root === undefined) throw new Error('当前会话没有有效的 DSH Workspace 工作目录。')
      const repositories: RepositoryState[] = []
      for (const fullPath of record.repositoryPaths) {
        exec.signal.throwIfAborted()
        const sshKey = await readGiteeSshKey(ctx)
        repositories.push(await ensureRepository(root, fullPath, exec.signal, sshKey ? activeSshAgent?.socketPath : undefined))
      }
      return { repositories }
    },
  }))
  const flows = new Map<string, OAuthFlow>()
  const sessions = new Map<string, OAuthSession>()
  let desktopOAuthResult: 'success' | 'failed' | undefined
  const desktopHost = process.env.ELECTRON_RUN_AS_NODE === '1'
    && /dsh-desktop-host[\\/]lib[\\/]index\.js$/u.test(process.argv[1] ?? '')
  const storedOAuthClient = await ctx.credentials.resolve(OAUTH_CLIENT_CREDENTIAL)
  const savedClient = parseOAuthClientCredentials(storedOAuthClient?.value)
  const legacyClientId = desktopHost
    ? [process.env.GITEE_ENT_WORKBENCH_DESKTOP_OAUTH_CLIENT_ID, config.desktopOAuthClientId, process.env[OAUTH_CLIENT_ID_ENV], config.oauthClientId]
    : [process.env[OAUTH_CLIENT_ID_ENV], config.oauthClientId]
  const legacyClientSecret = desktopHost
    ? [process.env.GITEE_ENT_WORKBENCH_DESKTOP_OAUTH_CLIENT_SECRET, config.desktopOAuthClientSecret, process.env[OAUTH_CLIENT_SECRET_ENV], config.oauthClientSecret]
    : [process.env[OAUTH_CLIENT_SECRET_ENV], config.oauthClientSecret]
  const configuredClientId = [
    savedClient.clientId,
    ...legacyClientId,
  ].find(value => value !== undefined && value.trim().length > 0)?.trim()
  const configuredClientSecret = [
    savedClient.clientSecret,
    ...legacyClientSecret,
  ].find(value => value !== undefined && value.length > 0)
  if (configuredClientId !== undefined || configuredClientSecret !== undefined) {
    const migratedClient: OAuthClientCredentials = {
      version: 1,
      ...(configuredClientId === undefined ? {} : { clientId: configuredClientId }),
      ...(configuredClientSecret === undefined ? {} : { clientSecret: configuredClientSecret }),
    }
    if (savedClient.clientId !== configuredClientId || savedClient.clientSecret !== configuredClientSecret) {
      await ctx.credentials.set(OAUTH_CLIENT_CREDENTIAL, JSON.stringify(migratedClient))
    }
  }
  const sharedCallbackOrigin = `http://127.0.0.1:${String(config.desktopOAuthCallbackPort)}`
  let sharedCallbackServer: Server | undefined
  let sharedCallbackServerStart: Promise<void> | undefined
  let sharedCallbackServerStop: Promise<void> | undefined
  let activeCallbackRequests = 0
  const secureCookie = ctx.webServer.protocol === 'https:'
  let sessionPersistence = Promise.resolve()
  let sessionsDirty = false

  const persistSessions = async (): Promise<void> => {
    const write = sessionPersistence.then(async () => {
      const snapshot: PersistedOAuthSessions = {
        version: 1,
        sessions: Array.from(sessions, ([id, session]) => ({ id, session })),
      }
      if (snapshot.sessions.length === 0) {
        await ctx.credentials.unset(OAUTH_SESSION_CREDENTIAL)
      } else {
        await ctx.credentials.set(OAUTH_SESSION_CREDENTIAL, JSON.stringify(snapshot))
      }
    })
    sessionPersistence = write.catch(() => {})
    try {
      await write
      sessionsDirty = false
    } catch (error) {
      sessionsDirty = true
      throw error
    }
  }

  const persistedSessions = await ctx.credentials.resolve(OAUTH_SESSION_CREDENTIAL)
  let needsSessionCleanup = false
  if (persistedSessions !== undefined) {
    try {
      const value = JSON.parse(persistedSessions.value) as Partial<PersistedOAuthSessions>
      if (value.version !== 1 || !Array.isArray(value.sessions)) throw new Error('Invalid OAuth session record')
      for (const entry of value.sessions) {
        if (typeof entry?.id !== 'string' || (entry.id !== 'desktop' && !/^[A-Za-z0-9_-]{32,}$/.test(entry.id))) {
          needsSessionCleanup = true
          continue
        }
        const session = entry.session
        if (typeof session?.accessToken !== 'string' || session.accessToken.length === 0
          || !Number.isFinite(session.expiresAt) || typeof session.user?.login !== 'string'
          || (typeof session.user.id !== 'number' && typeof session.user.id !== 'string')
          || (entry.id === 'desktop') !== (session.desktop === true)) {
          needsSessionCleanup = true
          continue
        }
        if (session.expiresAt <= Date.now() && typeof session.refreshToken !== 'string') {
          needsSessionCleanup = true
          continue
        }
        sessions.set(entry.id, {
          accessToken: session.accessToken,
          ...(typeof session.refreshToken === 'string' && session.refreshToken.length > 0 ? { refreshToken: session.refreshToken } : {}),
          expiresAt: session.expiresAt,
          ...(Number.isSafeInteger(session.expiresInMs) && session.expiresInMs! > 0 ? { expiresInMs: session.expiresInMs } : {}),
          ...(Number.isSafeInteger(session.issuedAt) ? { issuedAt: session.issuedAt } : {}),
          ...(session.desktop === true ? { desktop: true } : {}),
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
    // Keep npm exec outside the DSH workspace: its vendor CLAUDE.md symlink is treated as a broken workspace package.
    cwd: tmpdir(),
    env: { GITEE_ENT_MCP_ACCESS_TOKEN: '${credential:GITEE_ENT_MCP_ACCESS_TOKEN}' },
    toolLoading: 'on-demand',
  }), `gitee-ent-workbench: MCP ${MCP_SERVER_NAME}`)

  const oauthRefreshes = new Map<string, Promise<boolean>>()

  const refreshSession = async (id: string): Promise<boolean> => {
    const pending = oauthRefreshes.get(id)
    if (pending !== undefined) return pending
    const session = sessions.get(id)
    if (session === undefined || session.refreshToken === undefined) return false
    const refresh = (async () => {
      let grant: Awaited<ReturnType<typeof refreshOAuthToken>>
      try { grant = await refreshOAuthToken(session.refreshToken!) } catch { return false }
      if (grant === undefined || sessions.get(id) !== session) {
        if (sessions.get(id) === session && session.expiresAt <= Date.now()) {
          sessions.delete(id)
          await persistSessions().catch(() => {})
        }
        return false
      }
      const updated: OAuthSession = {
        ...session,
        accessToken: grant.accessToken,
        ...(grant.refreshToken === undefined ? {} : { refreshToken: grant.refreshToken }),
        issuedAt: grant.issuedAt,
        expiresInMs: grant.expiresInMs,
        expiresAt: grant.issuedAt + grant.expiresInMs,
      }
      sessions.set(id, updated)
      try {
        await persistSessions()
      } catch { /* Keep the refreshed grant in memory and retry persistence on the next cleanup tick. */ }
      return true
    })()
    oauthRefreshes.set(id, refresh)
    try { return await refresh }
    finally { if (oauthRefreshes.get(id) === refresh) oauthRefreshes.delete(id) }
  }

  const refreshDueSessions = async (): Promise<void> => {
    const now = Date.now()
    let sessionsChanged = false
    for (const [id, session] of sessions) {
      const refreshAt = session.issuedAt !== undefined && session.expiresInMs !== undefined
        ? session.issuedAt + session.expiresInMs / 2
        : session.expiresAt
      if (session.refreshToken !== undefined && (now >= refreshAt || session.expiresAt <= now)) {
        const refreshed = await refreshSession(id)
        if (!refreshed && session.expiresAt <= Date.now() && sessions.get(id) === session) {
          sessions.delete(id)
          sessionsChanged = true
        }
      }
    }
    if (sessionsChanged) await persistSessions()
  }

  const sessionForId = async (id: string): Promise<{ id: string; session: OAuthSession } | undefined> => {
    let session = sessions.get(id)
    if (session === undefined) return undefined
    const now = Date.now()
    const refreshDue = session.refreshToken !== undefined && (session.expiresAt <= now
      || (session.issuedAt !== undefined && session.expiresInMs !== undefined
        && now >= session.issuedAt + session.expiresInMs / 2))
    if (refreshDue) {
      await refreshSession(id)
      session = sessions.get(id)
      if (session === undefined) return undefined
    }
    if (session.expiresAt <= Date.now()) {
      sessions.delete(id)
      await persistSessions()
      return undefined
    }
    return { id, session }
  }

  const sessionCookieRenewal = (request: IncomingMessage, found: { id: string; session: OAuthSession } | undefined): Record<string, string> => {
    if (found === undefined || found.id === 'desktop') return {}
    const currentCookie = parseCookies(request.headers.cookie)[SESSION_COOKIE]
    if (currentCookie !== found.id) return {}
    return {
      'Set-Cookie': `${SESSION_COOKIE}=${found.id}; Path=/gitee-ent-workbench; HttpOnly; SameSite=Lax; Max-Age=${String(WEB_SESSION_COOKIE_TTL_SECONDS)}${secureCookie ? '; Secure' : ''}`,
    }
  }

  const cleanupTimer = setInterval(() => {
    const now = Date.now()
    for (const [key, flow] of flows) if (flow.expiresAt <= now) flows.delete(key)
    let sessionsChanged = false
    for (const [id, session] of sessions) {
      if (session.expiresAt <= now && session.refreshToken === undefined) {
        sessions.delete(id)
        sessionsChanged = true
      }
    }
    if (sessionsChanged || sessionsDirty) void persistSessions().catch(() => {})
    void refreshDueSessions().catch(() => {})
    void closeSharedCallbackServerIfIdle().catch(() => {})
  }, 60_000)
  cleanupTimer.unref()
  void refreshDueSessions().catch(() => {})
  ctx.effect(() => () => clearInterval(cleanupTimer), 'gitee-ent-workbench: expired state cleanup')

  const sessionOf = async (request: IncomingMessage): Promise<{ id: string; session: OAuthSession } | undefined> => {
    const id = parseCookies(request.headers.cookie)[SESSION_COOKIE]
    if (!id || id === 'desktop') return undefined
    return sessionForId(id)
  }

  const isDesktopRequest = (request: IncomingMessage, peer?: PeerScope): boolean => {
    if (!desktopHost || peer?.principal.kind !== 'owner') return false
    const secret = parseCookies(request.headers.cookie)['dsh-desktop-session']
    if (typeof secret !== 'string' || request.headers.origin !== undefined || request.headers['sec-fetch-site'] !== undefined) return false
    const authentication = (ctx as Context & {
      'connection.authentication': {
        authenticate: (request: {
          headers: IncomingMessage['headers']
          method?: string | undefined
          url?: string | undefined
          socket?: { readonly destroyed: boolean }
        }) => { peer?: PeerScope; rejection?: number }
      }
    })['connection.authentication']
    const admission = authentication.authenticate({
      headers: request.headers,
      method: request.method,
      url: request.url,
      socket: request.socket,
    })
    return 'peer' in admission && admission.peer === peer
  }

  const desktopSession = async (request: IncomingMessage, peer?: PeerScope): Promise<{ id: string; session: OAuthSession } | undefined> => {
    if (!isDesktopRequest(request, peer)) return undefined
    const found = Array.from(sessions).find(([, session]) => session.desktop === true)
    if (found === undefined) return undefined
    const [id] = found
    return sessionForId(id)
  }

  const sessionFor = async (request: IncomingMessage, peer?: PeerScope): Promise<{ id: string; session: OAuthSession } | undefined> =>
    (await desktopSession(request, peer)) ?? sessionOf(request)

  const requireSession = async (request: IncomingMessage, response: ServerResponse, peer?: PeerScope): Promise<OAuthSession | undefined> => {
    const found = await sessionFor(request, peer)
    if (found !== undefined) {
      const renewal = sessionCookieRenewal(request, found)['Set-Cookie']
      if (renewal !== undefined) response.setHeader('Set-Cookie', renewal)
      return found.session
    }
    sendError(response, 401, 'gitee-unauthorized', '请先使用 Gitee 授权。')
    return undefined
  }

  const requireMcpToken = async (response: ServerResponse): Promise<ResolvedMcpCredential | undefined> => {
    let configured = await ctx.credentials.resolve(MCP_CREDENTIAL)
    if (configured !== undefined) return { value: configured.value }
    sendError(response, 409, 'mcp-token-required', '请先配置 Gitee 企业 MCP 令牌。')
    return undefined
  }

  const callback = async (request: IncomingMessage, response: ServerResponse, callbackOrigin = ctx.webServer.getOrigin()): Promise<void> => {
    if (request.method !== 'GET') {
      sendMethodNotAllowed(response, 'GET')
      return
    }
    const requestUrl = new URL(String(request.url), callbackOrigin)
    const state = requestUrl.searchParams.get('state') ?? ''
    const cookieState = parseCookies(request.headers.cookie)[STATE_COOKIE] ?? ''
    const flow = flows.get(state)
    const callbackDesktop = flow?.desktop === true || (desktopHost && callbackOrigin === sharedCallbackOrigin)
    const callbackIsSecure = flow === undefined
      ? secureCookie
      : new URL(flow.redirectUri).protocol === 'https:'
    const clearState = clearCookie(STATE_COOKIE, CALLBACK_PATH, callbackIsSecure)

    const callbackUri = new URL(CALLBACK_PATH, callbackOrigin).toString()
    const validState = flow !== undefined && flow.redirectUri === callbackUri
      && flow.expiresAt > Date.now() && safeEqual(state, flow.state)
      && (flow.desktop || callbackOrigin === sharedCallbackOrigin || (Boolean(cookieState) && safeEqual(state, cookieState)))
    if (!validState) {
      if (flow?.desktop && flow.expiresAt > Date.now() && desktopOAuthResult !== 'success') desktopOAuthResult = 'failed'
      sendCallbackLanding(response, '/?gitee-ent-workbench=oauth-failed', callbackDesktop ? [] : [clearState], callbackDesktop, flow?.returnOrigin ?? ctx.webServer.getOrigin())
      return
    }
    flows.delete(state)

    const code = requestUrl.searchParams.get('code')
    if (!code || code.length > 4096 || requestUrl.searchParams.has('error')) {
      if (flow.desktop) desktopOAuthResult = 'failed'
      sendCallbackLanding(response, '/?gitee-ent-workbench=oauth-failed', flow.desktop ? [] : [clearState], flow.desktop, flow.returnOrigin)
      return
    }

    try {
      const grant = await exchangeOAuthCode(flow, code)
      const user = await getGiteeUser(grant.accessToken)
      const sessionId = flow.desktop ? 'desktop' : randomBytes(32).toString('base64url')
      const expiresAt = grant.issuedAt + grant.expiresInMs
      for (const [id, session] of sessions) {
        if (session.expiresAt <= Date.now() && session.refreshToken === undefined) sessions.delete(id)
      }
      const previousSession = sessions.get(sessionId)
      sessions.set(sessionId, {
        accessToken: grant.accessToken,
        ...(grant.refreshToken === undefined ? {} : { refreshToken: grant.refreshToken }),
        user,
        issuedAt: grant.issuedAt,
        expiresInMs: grant.expiresInMs,
        expiresAt,
        ...(flow.desktop ? { desktop: true } : {}),
      })
      try {
        await persistSessions()
      } catch {
        if (previousSession === undefined) sessions.delete(sessionId)
        else sessions.set(sessionId, previousSession)
        throw new Error('Unable to persist OAuth session')
      }
      if (flow.desktop) desktopOAuthResult = 'success'
      sendCallbackLanding(response, '/?gitee-ent-workbench=oauth-success', flow.desktop ? [] : [
        clearState,
        `${SESSION_COOKIE}=${sessionId}; Path=/gitee-ent-workbench; HttpOnly; SameSite=Lax; Max-Age=${String(WEB_SESSION_COOKIE_TTL_SECONDS)}${new URL(flow.returnOrigin).protocol === 'https:' ? '; Secure' : ''}`,
      ], flow.desktop, flow.returnOrigin)
    } catch {
      if (flow.desktop) desktopOAuthResult = 'failed'
      sendCallbackLanding(response, '/?gitee-ent-workbench=oauth-failed', flow.desktop ? [] : [clearState], flow.desktop, flow.returnOrigin)
    }
  }

  const ensureSharedCallbackServer = async (): Promise<void> => {
    if (webServerOwnsSharedCallback(ctx.webServer.getOrigin(), sharedCallbackOrigin)) return
    await sharedCallbackServerStop
    if (sharedCallbackServer?.listening) return
    if (sharedCallbackServerStart !== undefined) return sharedCallbackServerStart
    const server = createServer((request, response) => {
      const pathname = new URL(request.url ?? '/', sharedCallbackOrigin).pathname
      if (pathname !== CALLBACK_PATH) {
        response.writeHead(404, { 'Cache-Control': 'no-store' })
        response.end()
        return
      }
      if (request.method !== 'GET' || !trustedCallbackRequest(request, sharedCallbackOrigin, 'http:')) {
        response.writeHead(403, { 'Cache-Control': 'no-store' })
        response.end('forbidden')
        return
      }
      activeCallbackRequests += 1
      void callback(request, response, sharedCallbackOrigin).catch(() => {
        if (response.headersSent) response.destroy()
        else { response.writeHead(500, { 'Cache-Control': 'no-store' }); response.end('callback failed') }
      }).finally(() => {
        activeCallbackRequests -= 1
        void closeSharedCallbackServerIfIdle().catch(() => {})
      })
    })
    sharedCallbackServer = server
    const starting = new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(config.desktopOAuthCallbackPort, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
    sharedCallbackServerStart = starting
    try { await starting }
    catch (error) {
      if (sharedCallbackServer === server) sharedCallbackServer = undefined
      throw error
    } finally {
      if (sharedCallbackServerStart === starting) sharedCallbackServerStart = undefined
    }
  }

  const closeSharedCallbackServerIfIdle = async (): Promise<void> => {
    const sharedRedirectUri = new URL(CALLBACK_PATH, sharedCallbackOrigin).toString()
    if (activeCallbackRequests > 0 || Array.from(flows.values()).some(flow => flow.redirectUri === sharedRedirectUri && flow.expiresAt > Date.now())) return
    const server = sharedCallbackServer
    if (server === undefined || !server.listening) return
    sharedCallbackServer = undefined
    const stopping = new Promise<void>((resolve, reject) => {
      server.close(error => { if (error === undefined) resolve(); else reject(error) })
    })
    sharedCallbackServerStop = stopping
    try { await stopping }
    finally { if (sharedCallbackServerStop === stopping) sharedCallbackServerStop = undefined }
  }

  ctx.effect(() => async () => {
    const server = sharedCallbackServer
    sharedCallbackServer = undefined
    await sharedCallbackServerStart?.catch(() => {})
    await sharedCallbackServerStop?.catch(() => {})
    if (server === undefined || !server.listening) return
    await new Promise<void>((resolve, reject) => {
      server.close(error => { if (error === undefined) resolve(); else reject(error) })
      server.closeAllConnections()
    })
  }, 'gitee-ent-workbench: Desktop OAuth callback listener')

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
    const callbackOrigin = request.headers.host === new URL(sharedCallbackOrigin).host
      ? sharedCallbackOrigin
      : origin
    if (!trustedCallbackRequest(request, callbackOrigin, new URL(callbackOrigin).protocol as 'http:' | 'https:')) {
      response.writeHead(403, { 'Cache-Control': 'no-store' })
      response.end('forbidden')
      return
    }
    await callback(request, response, callbackOrigin)
  }), `gitee-ent-workbench: navigation ${CALLBACK_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'anonymous',
    path: CALLBACK_PATH,
    handler: (request, response) => {
      const callbackOrigin = request.headers.host === new URL(sharedCallbackOrigin).host
        ? sharedCallbackOrigin
        : ctx.webServer.getOrigin()
      void callback(request, response, callbackOrigin)
    },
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
        if (request.method === 'GET' && segments.length === 3 && segments[0] === 'enterprises'
          && segments[2] === 'work-item-sessions') {
          await cleanupExpiredDrafts()
          const enterpriseId = parseIdentifier(segments[1] ?? '')
          const programId = parseIdentifier(requestUrl.searchParams.get('program_id') ?? '')
          if (enterpriseId === undefined || programId === undefined) {
            sendError(response, 400, 'invalid-project', '企业和项目 ID 必须有效。')
            return
          }
          const bindings = [...sessionBindings.table('bindings').keys()]
            .map(key => sessionBindings.table('bindings').get(key))
            .filter((record): record is NonNullable<typeof record> => record !== undefined
              && record.active !== false
              && record.enterpriseId === enterpriseId && record.programId === programId)
            .map(record => ({
              workItemId: record.workItemId,
              sessionId: record.sessionId,
              repositoryPaths: record.repositoryPaths,
              ...(record.summary === undefined ? {} : { summary: record.summary }),
            }))
          sendJson(response, 200, { bindings })
          return
        }

        if ((request.method === 'POST' || request.method === 'DELETE')
          && segments.length === 1 && segments[0] === 'work-item-session') {
          const body = await readJson(request)
          const enterpriseId = parseIdentifier(String(body?.enterpriseId ?? ''))
          const programId = parseIdentifier(String(body?.programId ?? ''))
          const workItemId = typeof body?.workItemId === 'number' || typeof body?.workItemId === 'string'
            ? body.workItemId
            : undefined
          if (enterpriseId === undefined || programId === undefined || workItemId === undefined || String(workItemId).length === 0) {
            sendError(response, 400, 'invalid-work-item', '企业、项目和工作项 ID 必须有效。')
            return
          }
          let sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
          const draftId = typeof body?.draftId === 'string' ? body.draftId.trim() || undefined : undefined
          const discard = request.method === 'DELETE'
          if (discard && (!sessionId || !draftId)) {
            sendError(response, 400, 'invalid-work-item-draft', '取消工作项草稿需要有效的会话和草稿 ID。')
            return
          }
          const activate = body?.activate !== false
          const workspaceId = typeof body?.workspaceId === 'string' ? body.workspaceId.trim() : ''
          const summaryResult = body?.summary === undefined ? undefined : workItemSessionSummarySchema.safeParse(body.summary)
          if (summaryResult && !summaryResult.success) {
            sendError(response, 400, 'invalid-work-item-summary', '工作项摘要字段无效。')
            return
          }
          const summary = summaryResult?.data
          const rawRepositoryPaths = body?.repositoryPaths
          const repositoryPathList = rawRepositoryPaths === undefined ? undefined
            : Array.isArray(rawRepositoryPaths) && rawRepositoryPaths.every((path): path is string => typeof path === 'string')
              ? rawRepositoryPaths.map(normalizeRepositoryPath)
              : undefined
          if (rawRepositoryPaths !== undefined && (repositoryPathList === undefined
            || repositoryPathList.some(path => path === undefined))) {
            sendError(response, 400, 'invalid-repository-paths', '关联仓库路径无效。')
            return
          }
          const repositoryPaths = repositoryPathList?.filter((path): path is string => path !== undefined)
          const savedContext = typeof body?.context === 'string' ? body.context : undefined
          if (!discard && savedContext !== undefined && Buffer.byteLength(savedContext, 'utf8') > MAX_WORK_ITEM_CONTEXT_BYTES) {
            sendError(response, 400, 'invalid-work-item-context', '工作项上下文不能超过 16 KiB。')
            return
          }
          if (!discard && !workspaceId) {
            sendError(response, 400, 'workspace-required', '创建工作项会话需要有效的 DSH Workspace。')
            return
          }
          let key = workItemSessionKey(enterpriseId, programId, workItemId, sessionId)
          let releaseIdentity: (() => void) | undefined
          let releaseSession: (() => void) | undefined
          try {
            if (!sessionId) {
              const identityKey = `${enterpriseId}:${programId}:${String(workItemId)}`
              releaseIdentity = await acquireQueue(workItemIdentityQueues, identityKey)
              // Older clients and records used a work-item-only key.
              const legacyKey = workItemSessionKey(enterpriseId, programId, workItemId)
              const legacy = bindings.get(legacyKey)
              if (legacy !== undefined) {
                sessionId = legacy.sessionId
                key = legacyKey
              } else {
                const requestedSessionId = `gitee-workitem-${createHash('sha256').update(legacyKey).digest('hex')}`
                const requestedKey = workItemSessionKey(enterpriseId, programId, workItemId, requestedSessionId)
                const existing = bindings.get(requestedKey)
                if (existing !== undefined) {
                  sessionId = existing.sessionId
                  key = requestedKey
                } else {
                  const sessionController = (ctx as Context & {
                    sessionController: { create(request: { workspaceId: never; sessionId?: string }): Promise<{ sessionId: string }> }
                  }).sessionController
                  const created = await sessionController.create({
                    workspaceId: workspaceId as never,
                    sessionId: requestedSessionId,
                  })
                  sessionId = created.sessionId
                  key = workItemSessionKey(enterpriseId, programId, workItemId, sessionId)
                }
              }
            }
            releaseSession = await acquireQueue(workItemSessionQueues, sessionId)
            const existing = bindings.get(key)
            if (discard) {
              if (existing?.active === false && existing.draftId === draftId) {
                await bindings.delete(key)
              }
              sendJson(response, 200, { ok: true })
              return
            }
            const bindingFields = {
              active: activate,
              draftId: activate ? undefined : draftId,
              ...(savedContext === undefined ? {} : { context: savedContext }),
              ...(summary === undefined ? {} : { summary }),
              ...(repositoryPaths === undefined ? {} : { repositoryPaths }),
              updatedAt: new Date().toISOString(),
            }
            if (existing !== undefined) {
              if (existing.active === false) await bindings.put(key, { ...existing, ...bindingFields })
              else if (repositoryPaths !== undefined) await bindings.put(key, { ...existing, repositoryPaths })
              sendJson(response, 200, { sessionId: existing.sessionId, existing: true })
              return
            }
            if (!activate) {
              for (const existingKey of bindings.keys()) {
                const record = bindings.get(existingKey)
                if (record?.sessionId === sessionId && record.active === false) {
                  await bindings.delete(existingKey)
                }
              }
            }
            await bindings.put(key, {
              enterpriseId,
              programId,
              workItemId,
              sessionId,
              ...(repositoryPaths === undefined ? {} : { repositoryPaths }),
              ...bindingFields,
            })
            sendJson(response, 200, { sessionId, existing: false })
            return
          } catch (error) {
            console.error('Gitee work item session binding failed:', error)
            throw error
          } finally {
            releaseSession?.()
            releaseIdentity?.()
          }
        }

        if (request.method === 'GET' && segments.length === 1 && segments[0] === 'status') {
          const found = await sessionFor(request, peer)
          const mcpTokenConfigured = (await ctx.credentials.describe(MCP_CREDENTIAL)).configured
          const isDesktopOwner = isDesktopRequest(request, peer)
          const configuredClient = parseOAuthClientCredentials((await ctx.credentials.resolve(OAUTH_CLIENT_CREDENTIAL))?.value)
          sendJson(response, 200, {
            connected: found !== undefined,
            user: found?.session.user ?? null,
            oauthExpiresAt: found === undefined ? null : new Date(found.session.expiresAt).toISOString(),
            mcpTokenConfigured,
            oauthClientId: configuredClient.clientId ?? null,
            oauthSecretConfigured: Boolean(configuredClient.clientSecret),
            ...(isDesktopOwner ? {
              desktop: true,
              oauthRedirectUri: new URL(CALLBACK_PATH, sharedCallbackOrigin).toString(),
              oauthResult: desktopOAuthResult ?? null,
            } : {
              desktop: false,
              oauthRedirectUri: new URL(CALLBACK_PATH, isLoopbackOrigin(origin) ? sharedCallbackOrigin : origin).toString(),
              oauthResult: null,
            }),
          }, sessionCookieRenewal(request, found))
          return
        }

        if (request.method === 'GET' && segments.length === 1 && segments[0] === 'ssh-key') {
          if (await requireSession(request, response, peer) === undefined) return
          const sshKey = await readGiteeSshKey(ctx)
          sendJson(response, 200, { configured: sshKey !== undefined, publicKey: sshKey?.publicKey ?? null })
          return
        }

        if (request.method === 'POST' && segments.length === 1 && segments[0] === 'ssh-key') {
          if (await requireSession(request, response, peer) === undefined) return
          const sshKey = await createGiteeSshKey(ctx)
          await refreshSshAgent()
          sendJson(response, 200, { configured: true, publicKey: sshKey.publicKey })
          return
        }

        if (request.method === 'POST' && segments.length === 2 && segments[0] === 'oauth' && segments[1] === 'start') {
          const body = await readJson(request)
          const bodyClientId = typeof body?.clientId === 'string' ? body.clientId.trim() : ''
          const bodyClientSecret = typeof body?.clientSecret === 'string' ? body.clientSecret : ''
          const configuredClient = parseOAuthClientCredentials((await ctx.credentials.resolve(OAUTH_CLIENT_CREDENTIAL))?.value)
          const selectedClientId = bodyClientId || configuredClient.clientId || ''
          // Reuse the Host Secret only when the selected ID still identifies that same client.
          const selectedClientSecret = bodyClientSecret
            || (selectedClientId === configuredClient.clientId ? configuredClient.clientSecret : '')
          if (!selectedClientId || !selectedClientSecret || selectedClientId.length > 512 || selectedClientSecret.length > 2048) {
            sendError(response, 400, 'invalid-oauth-client', '请填写有效的 OAuth Client ID 和 Client Secret。')
            return
          }
          for (const [key, value] of flows) if (value.expiresAt <= Date.now()) flows.delete(key)
          if (flows.size >= 8) {
            sendError(response, 429, 'oauth-flow-limit', '当前有过多未完成的授权流程，请稍后重试。')
            return
          }

          const state = randomBytes(32).toString('base64url')
          const desktop = isDesktopRequest(request, peer)
          const sharedLoopbackCallback = desktop || isLoopbackOrigin(origin)
          if (sharedLoopbackCallback) {
            try { await ensureSharedCallbackServer() }
            catch {
              sendError(response, 503, 'oauth-callback-unavailable', '统一 OAuth 回调地址不可用，请确认该端口未被占用后重试。')
              return
            }
          }
          const redirectUri = new URL(CALLBACK_PATH, sharedLoopbackCallback ? sharedCallbackOrigin : origin).toString()
          await ctx.credentials.set(OAUTH_CLIENT_CREDENTIAL, JSON.stringify({
            version: 1,
            clientId: selectedClientId,
            clientSecret: selectedClientSecret,
          } satisfies OAuthClientCredentials))
          flows.set(state, {
            state,
            clientId: selectedClientId,
            clientSecret: selectedClientSecret,
            redirectUri,
            returnOrigin: sharedLoopbackCallback ? normalizeLoopbackOrigin(origin) : origin,
            expiresAt: Date.now() + FLOW_TTL_MS,
            desktop,
          })
          if (desktop) desktopOAuthResult = undefined
          const authorizationUrl = new URL('/oauth/authorize', GITEE_BASE)
          authorizationUrl.searchParams.set('client_id', selectedClientId)
          authorizationUrl.searchParams.set('redirect_uri', redirectUri)
          authorizationUrl.searchParams.set('response_type', 'code')
          authorizationUrl.searchParams.set('scope', OAUTH_SCOPE)
          authorizationUrl.searchParams.set('state', state)
          if (!sharedLoopbackCallback) setCookie(response, STATE_COOKIE, state, CALLBACK_PATH, FLOW_TTL_MS, secureCookie)
          sendJson(response, 200, { authorizationUrl: authorizationUrl.toString(), redirectUri, desktop })
          return
        }

        if (request.method === 'POST' && segments.length === 2 && segments[0] === 'oauth' && segments[1] === 'logout') {
          const found = await sessionFor(request, peer)
          if (found !== undefined) {
            sessions.delete(found.id)
            try {
              await persistSessions()
            } catch (error) {
              sessions.set(found.id, found.session)
              throw error
            }
          }
          sendJson(response, 200, { ok: true }, isDesktopRequest(request, peer)
            ? {}
            : { 'Set-Cookie': clearCookie(SESSION_COOKIE, '/gitee-ent-workbench', secureCookie) })
          return
        }

        if (request.method === 'GET' && segments.length === 1 && segments[0] === 'enterprises') {
          const found = await sessionFor(request, peer)
          if (found === undefined) {
            sendError(response, 401, 'gitee-unauthorized', '请先使用 Gitee 授权。')
            return
          }
          const page = parsePage(requestUrl.searchParams.get('page'), 1, Number.MAX_SAFE_INTEGER)
          const perPage = parsePage(requestUrl.searchParams.get('per_page'), 20, 100)
          let enterprises: unknown
          try {
            enterprises = await getUserEnterprises(found.session.accessToken, page, perPage)
          } catch (error) {
            if (asApiFailure(error).code !== 'gitee-oauth-invalid') throw error
            let refreshed = sessions.get(found.id)
            if (refreshed?.accessToken === found.session.accessToken) {
              if (!await refreshSession(found.id)) throw error
              refreshed = sessions.get(found.id)
            }
            if (refreshed === undefined) throw error
            enterprises = await getUserEnterprises(refreshed.accessToken, page, perPage)
          }
          const activeSession = await sessionFor(request, peer)
          sendJson(response, 200, { enterprises }, sessionCookieRenewal(request, activeSession))
          return
        }

        if (request.method === 'POST' && segments.length === 1 && segments[0] === 'mcp-credential') {
          if (await requireSession(request, response, peer) === undefined) return
          const body = await readJson(request)
          const token = typeof body?.token === 'string' ? body.token.trim() : ''
          if (!token || token.length > 4096) {
            sendError(response, 400, 'invalid-mcp-token', '请填写有效的 Gitee 企业 MCP 令牌。')
            return
          }
          await ctx.credentials.set(MCP_CREDENTIAL, token)
          sendJson(response, 200, { configured: (await ctx.credentials.describe(MCP_CREDENTIAL)).configured })
          return
        }

        if (request.method === 'DELETE' && segments.length === 1 && segments[0] === 'mcp-credential') {
          if (await requireSession(request, response, peer) === undefined) return
          await ctx.credentials.unset(MCP_CREDENTIAL)
          sendJson(response, 200, { configured: (await ctx.credentials.describe(MCP_CREDENTIAL)).configured })
          return
        }

        if (request.method === 'GET' && segments.length === 3 && segments[0] === 'enterprises' && segments[2] === 'programs') {
          if (await requireSession(request, response, peer) === undefined) return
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

        if (request.method === 'GET' && segments.length === 2 && segments[0] === 'enterprises' && segments[1] === 'issues') {
          if (await requireSession(request, response, peer) === undefined) return
          const enterpriseId = parseIdentifier(requestUrl.searchParams.get('enterprise_id') ?? '')
          if (enterpriseId === undefined) {
            sendError(response, 400, 'invalid-enterprise-id', 'enterprise_id 必须是正整数。')
            return
          }
          const credential = await requireMcpToken(response)
          if (credential === undefined) return
          const query = copyAllowedQuery(requestUrl.searchParams, [
            'project_id', 'program_id', 'state', 'only_related_me', 'assignee_id', 'author_id',
            'collaborator_ids', 'created_at', 'finished_at', 'plan_started_at', 'deadline', 'search',
            'filter_child', 'issue_state_ids', 'issue_type_id', 'label_ids', 'priority',
            'scrum_sprint_ids', 'scrum_version_ids', 'kanban_ids', 'kanban_column_ids', 'sort',
            'direction', 'page', 'per_page',
          ])
          query.set('show_scrum_sprints', 'true')
          const issues = await mcpEnterpriseRead(`/${enterpriseId}/issues?${query}`, credential.value)
          sendJson(response, 200, { issues, cached: false })
          return
        }

        if (request.method === 'GET' && segments.length === 1 && segments[0] === 'issue-types') {
          if (await requireSession(request, response, peer) === undefined) return
          const enterpriseId = parseIdentifier(requestUrl.searchParams.get('enterprise_id') ?? '')
          if (enterpriseId === undefined) {
            sendError(response, 400, 'invalid-enterprise-id', 'enterprise_id 必须是正整数。')
            return
          }
          const credential = await requireMcpToken(response)
          if (credential === undefined) return
          const query = copyAllowedQuery(requestUrl.searchParams, [
            'search', 'sort', 'direction', 'program_id', 'scope', 'category', 'page', 'per_page',
          ])
          const types = await mcpEnterpriseRead(`/${enterpriseId}/issue_types/enterprise_issue_types?${query}`, credential.value)
          sendJson(response, 200, { types, cached: false })
          return
        }

        if (request.method === 'GET' && segments.length === 3 && segments[0] === 'enterprises'
          && segments[2] === 'issue-states') {
          if (await requireSession(request, response, peer) === undefined) return
          const enterpriseId = parseIdentifier(segments[1] ?? '')
          const issueTypeId = parseIdentifier(requestUrl.searchParams.get('issue_type_id') ?? '')
          if (enterpriseId === undefined || issueTypeId === undefined) {
            sendError(response, 400, 'invalid-issue-state-query', '企业 ID 和 issue_type_id 必须是正整数。')
            return
          }
          const credential = await requireMcpToken(response)
          if (credential === undefined) return
          const query = copyAllowedQuery(requestUrl.searchParams, ['sort', 'direction', 'page', 'per_page'])
          const states = await mcpEnterpriseRead(`/${enterpriseId}/issue_types/${issueTypeId}/issue_states?${query}`, credential.value)
          sendJson(response, 200, { states, cached: false })
          return
        }

        if (request.method === 'GET' && segments.length === 1 && segments[0] === 'user') {
          if (await requireSession(request, response, peer) === undefined) return
          const credential = await requireMcpToken(response)
          if (credential === undefined) return
          const user = await mcpEnterpriseRead('/users', credential.value)
          sendJson(response, 200, { user, cached: false })
          return
        }

        if (request.method === 'GET' && segments.length === 3 && segments[0] === 'enterprises'
          && segments[2] === 'members') {
          if (await requireSession(request, response, peer) === undefined) return
          const enterpriseId = parseIdentifier(segments[1] ?? '')
          if (enterpriseId === undefined) {
            sendError(response, 400, 'invalid-enterprise-id', 'enterpriseId 必须是正整数。')
            return
          }
          const credential = await requireMcpToken(response)
          if (credential === undefined) return
          const query = copyAllowedQuery(requestUrl.searchParams, [
            'ident', 'is_block', 'group_id', 'role_id', 'search', 'sort', 'direction',
            'include_member_histories', 'page', 'per_page',
          ])
          const members = await mcpEnterpriseRead(`/${enterpriseId}/members?${query}`, credential.value)
          sendJson(response, 200, { members, cached: false })
          return
        }

        if (request.method === 'GET' && segments.length === 4 && segments[0] === 'enterprises' && segments[2] === 'programs') {
          const session = await requireSession(request, response, peer)
          if (session === undefined) return
          const enterpriseId = parseIdentifier(segments[1] ?? '')
          const programId = parseIdentifier(segments[3] ?? '')
          if (enterpriseId === undefined || programId === undefined) {
            sendError(response, 400, 'invalid-project-id', 'enterpriseId 和 programId 必须是正整数。')
            return
          }
          const credential = await requireMcpToken(response)
          if (credential === undefined) return
          const repositoriesPath = `/${enterpriseId}/programs/${programId}/projects?page=1&per_page=100`
          const programPath = `/${enterpriseId}/programs/${programId}`
          const overviewPath = `/${enterpriseId}/programs/${programId}/overview`
          const [program, repositories, overview] = await Promise.all([
            mcpEnterpriseRead(programPath, credential.value),
            mcpEnterpriseRead(repositoriesPath, credential.value),
            mcpEnterpriseRead(overviewPath, credential.value),
          ])
          const value: ProjectData = { program, repositories, overview, loadedAt: new Date().toISOString() }
          sendJson(response, 200, { ...value, cached: false })
          return
        }

        if (request.method === 'GET' && segments.length === 5 && segments[0] === 'enterprises'
          && segments[2] === 'programs' && segments[4] === 'overview') {
          if (await requireSession(request, response, peer) === undefined) return
          const enterpriseId = parseIdentifier(segments[1] ?? '')
          const programId = parseIdentifier(segments[3] ?? '')
          if (enterpriseId === undefined || programId === undefined) {
            sendError(response, 400, 'invalid-project-id', 'enterpriseId 和 programId 必须是正整数。')
            return
          }
          const credential = await requireMcpToken(response)
          if (credential === undefined) return
          const overview = await mcpEnterpriseRead(`/${enterpriseId}/programs/${programId}/overview`, credential.value)
          sendJson(response, 200, { overview, loadedAt: new Date().toISOString(), cached: false })
          return
        }

        if (request.method === 'GET' && segments.length === 5 && segments[0] === 'enterprises'
          && segments[2] === 'programs' && segments[4] === 'issues') {
          if (await requireSession(request, response, peer) === undefined) return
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
          const category = requestUrl.searchParams.get('category')
          const assigneeId = requestUrl.searchParams.get('assignee_id')
          const stateIds = requestUrl.searchParams.get('issue_state_ids')
          if (search.length > 100) {
            sendError(response, 400, 'invalid-search', '工作项搜索词不能超过 100 个字符。')
            return
          }
          if (category !== null && category !== 'requirement' && category !== 'task' && category !== 'bug') {
            sendError(response, 400, 'invalid-category', '工作项分类无效。')
            return
          }
          const issueQuery = new URLSearchParams({ page: String(page), per_page: String(perPage) })
          if (search) issueQuery.set('search', search)
          if (assigneeId !== null && /^\d+$/.test(assigneeId)) issueQuery.set('assignee_id', assigneeId)
          if (stateIds !== null && /^[\d,]+$/.test(stateIds)) issueQuery.set('issue_state_ids', stateIds)
          if (category !== null) {
            issueQuery.set('issue_type_category', category)
          }
          const issues = await mcpEnterpriseRead(
            `/${enterpriseId}/programs/${programId}/issues?${issueQuery}`,
            credential.value,
          )
          const totalCount = listTotalCount(issues)
          const value: IssuePageData = {
            issues,
            page,
            perPage,
            hasMore: totalCount !== undefined
              ? page * perPage < totalCount
              : listLength(issues) >= perPage,
            loadedAt: new Date().toISOString(),
          }
          sendJson(response, 200, { ...value, cached: false })
          return
        }

        if (request.method === 'GET' && segments.length === 6 && segments[0] === 'enterprises'
          && segments[2] === 'issues' && segments[4] === 'detail') {
          if (await requireSession(request, response, peer) === undefined) return
          const enterpriseId = parseIdentifier(segments[1] ?? '')
          const issueId = segments[3] ?? ''
          const section = segments[5]
          if (enterpriseId === undefined || !/^[A-Za-z0-9_-]{1,100}$/.test(issueId)) {
            sendError(response, 400, 'invalid-work-item-id', '企业 ID 或工作项 ID 无效。')
            return
          }
          if (section !== 'related' && section !== 'reviews' && section !== 'attachments'
            && section !== 'notes' && section !== 'logs') {
            sendError(response, 404, 'not-found', '未找到工作项详情区块。')
            return
          }
          const credential = await requireMcpToken(response)
          if (credential === undefined) return
          const basePath = `/${enterpriseId}/issues/${encodeURIComponent(issueId)}`
          const sectionPaths = {
            related: `${basePath}/link_issues?page=1&per_page=100`,
            reviews: `${basePath}/link_pull_request?page=1&per_page=100`,
            attachments: `${basePath}/attach_files`,
            notes: `${basePath}/notes?page=1&per_page=100&direction=desc`,
            logs: `${basePath}/operate_logs?limit=100`,
          } as const
          const data = await mcpEnterpriseRead(sectionPaths[section], credential.value)
          sendJson(response, 200, { section, data, cached: false })
          return
        }

        if (request.method === 'GET' && segments.length === 5 && segments[0] === 'enterprises'
          && segments[2] === 'issues' && segments[4] === 'detail') {
          if (await requireSession(request, response, peer) === undefined) return
          const enterpriseId = parseIdentifier(segments[1] ?? '')
          const issueId = segments[3] ?? ''
          if (enterpriseId === undefined || !/^[A-Za-z0-9_-]{1,100}$/.test(issueId)) {
            sendError(response, 400, 'invalid-work-item-id', '企业 ID 或工作项 ID 无效。')
            return
          }
          const credential = await requireMcpToken(response)
          if (credential === undefined) return
          const basePath = `/${enterpriseId}/issues/${encodeURIComponent(issueId)}`
          const [detail, children] = await Promise.allSettled([
            mcpEnterpriseRead(`${basePath}?qt=id`, credential.value),
            mcpEnterpriseRead(`/${enterpriseId}/issues?parent_id=${encodeURIComponent(issueId)}&page=1&per_page=100`, credential.value),
          ])
          if (detail.status === 'rejected') throw detail.reason
          if (children.status === 'rejected') throw children.reason
          const childPayload = children.value
          const childRecords = listRecords(childPayload)
          const childTotalCount = typeof childPayload === 'object' && childPayload !== null && !Array.isArray(childPayload)
            ? listTotalCount(childPayload) ?? childRecords.length
            : childRecords.length
          sendJson(response, 200, {
            detail: detail.value,
            children: childRecords,
            childrenCount: childTotalCount,
            loadedAt: new Date().toISOString(),
            cached: false,
          })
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
          const found = await sessionFor(request, peer)
          if (found !== undefined) {
            sessions.delete(found.id)
            await persistSessions()
            sendError(response, failure.status, failure.code, failure.message, isDesktopRequest(request, peer)
              ? {}
              : { 'Set-Cookie': clearCookie(SESSION_COOKIE, '/gitee-ent-workbench', secureCookie) })
            return
          }
        }
        sendError(response, failure.status, failure.code, failure.message)
      }
    },
  }), `gitee-ent-workbench: ${API_PREFIX}/<api>`)
}
