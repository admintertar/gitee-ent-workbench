/** Handle OAuth status, login, logout, and enterprise account routes. */
import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import {
  CALLBACK_PATH, SESSION_COOKIE, STATE_COOKIE, GITEE_BASE, MCP_CREDENTIAL,
  OAUTH_CLIENT_CREDENTIAL, OAUTH_SCOPE, FLOW_TTL_MS,
} from '../config.ts'
import { parseOAuthClientCredentials, type OAuthClientCredentials } from '../oauth/types.ts'
import { asApiFailure, getUserEnterprises } from '../gitee/api.ts'
import { clearCookie, setCookie } from '../http/cookies.ts'
import { sendJson, sendError, readJson } from '../http/responses.ts'
import { parsePage } from '../http/parsing.ts'
import { isLoopbackOrigin, normalizeLoopbackOrigin } from '../http/security.ts'
import type { ApiRuntime } from './runtime.ts'

/** 匹配路径后返回 true，抛出的上游错误由 API 入口统一处理。 */
export async function handleOAuthRoute(
  runtime: ApiRuntime,
  request: IncomingMessage,
  response: ServerResponse,
  peer: PeerScope | undefined,
  origin: string,
  segments: readonly string[],
  requestUrl: URL,
): Promise<boolean> {
  const {
    ctx, flows, sessions, sharedCallbackOrigin, secureCookie, sessionFor,
    sessionCookieRenewal, isDesktopRequest, ensureSharedCallbackServer,
    refreshSession, persistSessions,
  } = runtime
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
        oauthResult: runtime.desktopOAuthResult ?? null,
      } : {
        desktop: false,
        oauthRedirectUri: new URL(CALLBACK_PATH, isLoopbackOrigin(origin) ? sharedCallbackOrigin : origin).toString(),
        oauthResult: null,
      }),
    }, sessionCookieRenewal(request, found))
    return true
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
      return true
    }
    for (const [key, value] of flows) if (value.expiresAt <= Date.now()) flows.delete(key)
    if (flows.size >= 8) {
      sendError(response, 429, 'oauth-flow-limit', '当前有过多未完成的授权流程，请稍后重试。')
      return true
    }

    const state = randomBytes(32).toString('base64url')
    const desktop = isDesktopRequest(request, peer)
    // 本机 Web 和 Desktop 共用 loopback listener，由 Host 保存一次性 state。
    const sharedLoopbackCallback = desktop || isLoopbackOrigin(origin)
    if (sharedLoopbackCallback) {
      try { await ensureSharedCallbackServer() }
      catch {
        sendError(response, 503, 'oauth-callback-unavailable', '统一 OAuth 回调地址不可用，请确认该端口未被占用后重试。')
        return true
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
    if (desktop) runtime.desktopOAuthResult = undefined
    const authorizationUrl = new URL('/oauth/authorize', GITEE_BASE)
    authorizationUrl.searchParams.set('client_id', selectedClientId)
    authorizationUrl.searchParams.set('redirect_uri', redirectUri)
    authorizationUrl.searchParams.set('response_type', 'code')
    authorizationUrl.searchParams.set('scope', OAUTH_SCOPE)
    authorizationUrl.searchParams.set('state', state)
    if (!sharedLoopbackCallback) setCookie(response, STATE_COOKIE, state, CALLBACK_PATH, FLOW_TTL_MS, secureCookie)
    sendJson(response, 200, { authorizationUrl: authorizationUrl.toString(), redirectUri, desktop })
    return true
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
    // Desktop 会话由 Host 认证定位，Web 会话还需清理浏览器 cookie。
    sendJson(response, 200, { ok: true }, isDesktopRequest(request, peer)
      ? {}
      : { 'Set-Cookie': clearCookie(SESSION_COOKIE, '/gitee-ent-workbench', secureCookie) })
    return true
  }

  if (request.method === 'GET' && segments.length === 1 && segments[0] === 'enterprises') {
    const found = await sessionFor(request, peer)
    if (found === undefined) {
      sendError(response, 401, 'gitee-unauthorized', '请先使用 Gitee 授权。')
      return true
    }
    const page = parsePage(requestUrl.searchParams.get('page'), 1, Number.MAX_SAFE_INTEGER)
    const perPage = parsePage(requestUrl.searchParams.get('per_page'), 20, 100)
    let enterprises: unknown
    try {
      enterprises = await getUserEnterprises(found.session.accessToken, page, perPage)
    } catch (error) {
      if (asApiFailure(error).code !== 'gitee-oauth-invalid') throw error
      // 并发请求可能已刷新会话，先复用新令牌，再决定是否发起刷新。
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
    return true
  }
  return false
}
