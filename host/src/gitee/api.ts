/** Gitee OAuth and enterprise API adapters with stable error mapping. */
import {
  GITEE_BASE, USER_API_BASE, ENTERPRISE_API_BASE, DEFAULT_OAUTH_TOKEN_TTL_MS,
  REQUEST_TIMEOUT_MS, USER_AGENT, MCP_USER_AGENT,
} from '../config.ts'
import type { OAuthFlow, WorkbenchUser } from '../oauth/types.ts'

/** Gitee and MCP responses normalized into the Host API's stable error shape. */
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

async function readGiteeResponse(response: Response): Promise<GiteeResponse> {
  if (!response.ok) return { ok: false, status: response.status, data: null }
  try {
    return { ok: true, status: response.status, data: await response.json() }
  } catch {
    return { ok: false, status: 502, data: null }
  }
}

async function giteeJson(url: URL | string, options: RequestInit = {}): Promise<GiteeResponse> {
  // Bound every upstream request and reject redirects so credentials cannot follow an unexpected origin.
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

export function safeHttpUrl(value: unknown): string | null {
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

export async function getGiteeUser(accessToken: string): Promise<WorkbenchUser> {
  const endpoint = `${USER_API_BASE}/user`
  const bearer = await giteeJson(endpoint, { headers: { Authorization: `Bearer ${accessToken}` } })
  let response = bearer
  if (!bearer.ok && (bearer.status === 401 || bearer.status === 403)) {
    // Some Gitee deployments only accept the legacy query-token form for user lookup.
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

/** 以请求开始时间计算失效时间，避免网络耗时延长令牌的本地有效期。 */
export async function exchangeOAuthCode(flow: OAuthFlow, code: string): Promise<{ accessToken: string; refreshToken?: string; expiresInMs: number; issuedAt: number }> {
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

export async function refreshOAuthToken(refreshToken: string): Promise<{ accessToken: string; refreshToken?: string; expiresInMs: number; issuedAt: number } | undefined> {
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

/** 企业列表使用用户 OAuth 授权，兼容 Bearer 和旧查询参数两种方式。 */
export async function getUserEnterprises(accessToken: string, page: number, perPage: number): Promise<unknown> {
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

/** 企业数据接口单独使用 MCP 令牌，调用方按错误类型区分两类授权。 */
export async function mcpEnterpriseRead(path: string, token: string): Promise<unknown> {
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

export function asApiFailure(error: unknown): ApiFailure {
  if (typeof error === 'object' && error !== null && 'status' in error && 'code' in error && 'message' in error) {
    const candidate = error as ApiFailure
    return { status: candidate.status, code: candidate.code, message: candidate.message }
  }
  return { status: 502, code: 'gitee-unavailable', message: 'Gitee 请求失败，请检查网络后重试。' }
}
