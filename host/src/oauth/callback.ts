/** 管理 Gitee 授权回调、共享 loopback listener 和回调生命周期。 */
import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { CALLBACK_PATH, SESSION_COOKIE, STATE_COOKIE, WEB_SESSION_COOKIE_TTL_SECONDS } from '../config.ts'
import type { Config } from '../config.ts'
import { exchangeOAuthCode, getGiteeUser } from '../gitee/api.ts'
import { clearCookie, parseCookies } from '../http/cookies.ts'
import { sendCallbackLanding } from '../http/callback-page.ts'
import { trustedCallbackRequest, webServerOwnsSharedCallback, safeEqual } from '../http/security.ts'
import { sendMethodNotAllowed } from '../http/responses.ts'
import type { OAuthFlow, OAuthSession } from './types.ts'
import type { OAuthSessionService } from './sessions.ts'

/** Desktop 授权结果通过可读写状态容器供 API 实时查询。 */
export interface DesktopOAuthResultState {
  get(): 'success' | 'failed' | undefined
  set(value: 'success' | 'failed' | undefined): void
}

/** 回调服务提供 flow 表、loopback 服务启动与空闲关闭能力。 */
export interface OAuthCallbackService {
  readonly flows: Map<string, OAuthFlow>
  readonly sharedCallbackOrigin: string
  readonly ensureSharedCallbackServer: () => Promise<void>
  readonly closeSharedCallbackServerIfIdle: () => Promise<void>
  readonly register: () => void
}

/** 注册 OAuth 浏览器和 Desktop 回调，并维护 one-time state 与授权会话。 */
export function createOAuthCallbackService(
  ctx: Context,
  config: Config,
  desktopHost: boolean,
  sessions: Map<string, OAuthSession>,
  sessionService: OAuthSessionService,
  desktopOAuthResult: DesktopOAuthResultState,
): OAuthCallbackService {
  const flows = new Map<string, OAuthFlow>()
  const sharedCallbackOrigin = `http://127.0.0.1:${String(config.desktopOAuthCallbackPort)}`
  const secureCookie = ctx.webServer.protocol === 'https:'
  let server: Server | undefined
  let serverStart: Promise<void> | undefined
  let serverStop: Promise<void> | undefined
  let activeRequests = 0

  /** 验证 state 与回调地址，完成授权码交换并写入 Web 或 Desktop 会话。 */
  const handleCallback = async (
    request: IncomingMessage,
    response: ServerResponse,
    callbackOrigin = ctx.webServer.getOrigin(),
  ): Promise<void> => {
    if (request.method !== 'GET') {
      sendMethodNotAllowed(response, 'GET')
      return
    }
    const requestUrl = new URL(String(request.url), callbackOrigin)
    const state = requestUrl.searchParams.get('state') ?? ''
    const cookieState = parseCookies(request.headers.cookie)[STATE_COOKIE] ?? ''
    const flow = flows.get(state)
    const callbackDesktop = flow?.desktop === true || (desktopHost && callbackOrigin === sharedCallbackOrigin)
    const callbackIsSecure = flow === undefined ? secureCookie : new URL(flow.redirectUri).protocol === 'https:'
    const clearState = clearCookie(STATE_COOKIE, CALLBACK_PATH, callbackIsSecure)

    const callbackUri = new URL(CALLBACK_PATH, callbackOrigin).toString()
    const validState = flow !== undefined && flow.redirectUri === callbackUri
      && flow.expiresAt > Date.now() && safeEqual(state, flow.state)
      && (flow.desktop || callbackOrigin === sharedCallbackOrigin || (Boolean(cookieState) && safeEqual(state, cookieState)))
    if (!validState) {
      if (flow?.desktop && flow.expiresAt > Date.now() && desktopOAuthResult.get() !== 'success') {
        desktopOAuthResult.set('failed')
      }
      sendCallbackLanding(
        response,
        '/?gitee-ent-workbench=oauth-failed',
        callbackDesktop ? [] : [clearState],
        callbackDesktop,
        flow?.returnOrigin ?? ctx.webServer.getOrigin(),
      )
      return
    }
    flows.delete(state)

    const code = requestUrl.searchParams.get('code')
    if (!code || code.length > 4096 || requestUrl.searchParams.has('error')) {
      if (flow.desktop) desktopOAuthResult.set('failed')
      sendCallbackLanding(response, '/?gitee-ent-workbench=oauth-failed', flow.desktop ? [] : [clearState], flow.desktop, flow.returnOrigin)
      return
    }

    try {
      const grant = await exchangeOAuthCode(flow, code)
      const user = await getGiteeUser(grant.accessToken)
      const sessionId = flow.desktop ? 'desktop' : randomBytes(32).toString('base64url')
      for (const [id, session] of sessions) {
        if (session.expiresAt <= Date.now() && session.refreshToken === undefined) sessions.delete(id)
      }
      const previousSession = sessions.get(sessionId)
      const newSession: OAuthSession = {
        accessToken: grant.accessToken,
        ...(grant.refreshToken === undefined ? {} : { refreshToken: grant.refreshToken }),
        user,
        issuedAt: grant.issuedAt,
        expiresInMs: grant.expiresInMs,
        expiresAt: grant.issuedAt + grant.expiresInMs,
        ...(flow.desktop ? { desktop: true } : {}),
      }
      sessions.set(sessionId, newSession)
      try {
        await sessionService.persist()
      } catch {
        if (previousSession === undefined) sessions.delete(sessionId)
        else sessions.set(sessionId, previousSession)
        throw new Error('Unable to persist OAuth session')
      }
      if (flow.desktop) desktopOAuthResult.set('success')
      sendCallbackLanding(response, '/?gitee-ent-workbench=oauth-success', flow.desktop ? [] : [
        clearState,
        `${SESSION_COOKIE}=${sessionId}; Path=/gitee-ent-workbench; HttpOnly; SameSite=Lax; Max-Age=${String(WEB_SESSION_COOKIE_TTL_SECONDS)}${new URL(flow.returnOrigin).protocol === 'https:' ? '; Secure' : ''}`,
      ], flow.desktop, flow.returnOrigin)
    } catch {
      if (flow.desktop) desktopOAuthResult.set('failed')
      sendCallbackLanding(response, '/?gitee-ent-workbench=oauth-failed', flow.desktop ? [] : [clearState], flow.desktop, flow.returnOrigin)
    }
  }

  /** 并发启动时复用 listener，并在确认绑定成功后清除启动错误监听。 */
  const ensureSharedCallbackServer = async (): Promise<void> => {
    if (webServerOwnsSharedCallback(ctx.webServer.getOrigin(), sharedCallbackOrigin)) return
    await serverStop
    if (server?.listening) return
    if (serverStart !== undefined) return serverStart

    const nextServer = createServer((request, response) => {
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
      activeRequests += 1
      void handleCallback(request, response, sharedCallbackOrigin).catch(() => {
        if (response.headersSent) response.destroy()
        else {
          response.writeHead(500, { 'Cache-Control': 'no-store' })
          response.end('callback failed')
        }
      }).finally(() => {
        activeRequests -= 1
        void closeSharedCallbackServerIfIdle().catch(() => {})
      })
    })
    server = nextServer
    const starting = new Promise<void>((resolve, reject) => {
      nextServer.once('error', reject)
      nextServer.listen(config.desktopOAuthCallbackPort, '127.0.0.1', () => {
        nextServer.off('error', reject)
        resolve()
      })
    })
    serverStart = starting
    try {
      await starting
    } catch (error) {
      if (server === nextServer) server = undefined
      throw error
    } finally {
      if (serverStart === starting) serverStart = undefined
    }
  }

  /** 只有无活动回调且没有有效 flow 时才停止共用 loopback listener。 */
  const closeSharedCallbackServerIfIdle = async (): Promise<void> => {
    const sharedRedirectUri = new URL(CALLBACK_PATH, sharedCallbackOrigin).toString()
    const hasLiveFlow = Array.from(flows.values()).some(flow =>
      flow.redirectUri === sharedRedirectUri && flow.expiresAt > Date.now())
    if (activeRequests > 0 || hasLiveFlow) return
    const current = server
    if (current === undefined || !current.listening) return
    server = undefined
    const stopping = new Promise<void>((resolve, reject) => {
      current.close(error => {
        if (error === undefined) resolve()
        else reject(error)
      })
    })
    serverStop = stopping
    try {
      await stopping
    } finally {
      if (serverStop === stopping) serverStop = undefined
    }
  }

  /** 等待启动与停止中的 listener，再关闭连接，避免插件卸载后留有端口。 */
  const closeSharedCallbackServer = async (): Promise<void> => {
    const current = server
    server = undefined
    await serverStart?.catch(() => {})
    await serverStop?.catch(() => {})
    if (current === undefined || !current.listening) return
    await new Promise<void>((resolve, reject) => {
      current.close(error => {
        if (error === undefined) resolve()
        else reject(error)
      })
      current.closeAllConnections()
    })
  }

  /** 处理跨站 Gitee 顶层导航并保留匿名 exact 路由作为回调 fallback。 */
  const registerWebCallbacks = (): void => {
    ctx.effect(() => closeSharedCallbackServer, 'gitee-ent-workbench: Desktop OAuth callback listener')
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
      await handleCallback(request, response, callbackOrigin)
    }), `gitee-ent-workbench: navigation ${CALLBACK_PATH}`)

    ctx.effect(() => ctx.webServer.register({
      kind: 'exact',
      auth: 'anonymous',
      path: CALLBACK_PATH,
      handler: (request, response) => {
        const callbackOrigin = request.headers.host === new URL(sharedCallbackOrigin).host
          ? sharedCallbackOrigin
          : ctx.webServer.getOrigin()
        void handleCallback(request, response, callbackOrigin)
      },
    }), `gitee-ent-workbench: GET ${CALLBACK_PATH}`)
  }

  return { flows, sharedCallbackOrigin, ensureSharedCallbackServer, closeSharedCallbackServerIfIdle, register: registerWebCallbacks }
}
