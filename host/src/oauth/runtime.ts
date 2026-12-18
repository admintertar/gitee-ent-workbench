/** 组合 OAuth 凭据、会话认证、定时维护和回调生命周期。 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import type { Config } from '../config.ts'
import { parseCookies } from '../http/cookies.ts'
import type { OAuthFlow, OAuthSession } from './types.ts'
import { createOAuthCallbackService } from './callback.ts'
import { importOAuthClientCredentials, isDesktopHost } from './client-credentials.ts'
import { createOAuthSessionService, loadOAuthSessions, type OAuthSessionService } from './sessions.ts'

/** 暴露给 API 路由的 OAuth 运行时接口。 */
export interface OAuthRuntime {
  readonly flows: Map<string, OAuthFlow>
  readonly sessions: Map<string, OAuthSession>
  desktopOAuthResult: 'success' | 'failed' | undefined
  readonly sharedCallbackOrigin: string
  readonly secureCookie: boolean
  readonly sessionFor: (request: IncomingMessage, peer?: PeerScope) => Promise<{ id: string; session: OAuthSession } | undefined>
  readonly requireSession: (request: IncomingMessage, response: ServerResponse, peer?: PeerScope) => Promise<OAuthSession | undefined>
  readonly requireMcpToken: (response: ServerResponse) => Promise<{ readonly value: string } | undefined>
  readonly sessionCookieRenewal: OAuthSessionService['renewCookie']
  readonly isDesktopRequest: (request: IncomingMessage, peer?: PeerScope) => boolean
  readonly ensureSharedCallbackServer: () => Promise<void>
  readonly refreshSession: (id: string) => Promise<boolean>
  readonly persistSessions: () => Promise<void>
  /** 将 OAuth 回调路由与监听器关闭清理接入 Cordis 生命周期。 */
  readonly registerCallbacks: () => void
}

/** 初始化共享凭据、恢复会话并构造 Web 与 Desktop 共用的 OAuth 服务。 */
export async function createOAuthRuntime(ctx: Context, config: Config): Promise<OAuthRuntime> {
  const desktopHost = isDesktopHost()
  await importOAuthClientCredentials(ctx, config, desktopHost)

  const secureCookie = ctx.webServer.protocol === 'https:'
  const sessions = new Map<string, OAuthSession>()
  const sessionService = createOAuthSessionService(ctx, sessions, {
    secureCookie,
    isDesktopRequest,
  })
  const needsSessionCleanup = await loadOAuthSessions(ctx, sessions)
  if (needsSessionCleanup) await sessionService.persist()

  let currentDesktopOAuthResult: 'success' | 'failed' | undefined
  const callbackService = createOAuthCallbackService(
    ctx,
    config,
    desktopHost,
    sessions,
    sessionService,
    {
      get: () => currentDesktopOAuthResult,
      set: value => { currentDesktopOAuthResult = value },
    },
  )

  // 过期 flow、session、刷新重试和空闲 loopback listener 共用 60 秒维护周期。
  const cleanupTimer = setInterval(() => {
    const now = Date.now()
    for (const [key, flow] of callbackService.flows) {
      if (flow.expiresAt <= now) callbackService.flows.delete(key)
    }
    let sessionsChanged = false
    for (const [id, session] of sessions) {
      if (session.expiresAt <= now && session.refreshToken === undefined) {
        sessions.delete(id)
        sessionsChanged = true
      }
    }
    if (sessionsChanged || sessionService.dirty) void sessionService.persist().catch(() => {})
    void sessionService.refreshDue().catch(() => {})
    void callbackService.closeSharedCallbackServerIfIdle().catch(() => {})
  }, 60_000)
  cleanupTimer.unref()
  void sessionService.refreshDue().catch(() => {})
  ctx.effect(() => () => clearInterval(cleanupTimer), 'gitee-ent-workbench: expired state cleanup')

  /** 仅接受通过 DSH Host Authentication 验证的 Desktop owner 请求。 */
  function isDesktopRequest(request: IncomingMessage, peer?: PeerScope): boolean {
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

  return {
    flows: callbackService.flows,
    sessions,
    get desktopOAuthResult() { return currentDesktopOAuthResult },
    set desktopOAuthResult(value) { currentDesktopOAuthResult = value },
    sharedCallbackOrigin: callbackService.sharedCallbackOrigin,
    secureCookie,
    sessionFor: sessionService.sessionFor,
    requireSession: sessionService.requireSession,
    requireMcpToken: sessionService.requireMcpToken,
    sessionCookieRenewal: sessionService.renewCookie,
    isDesktopRequest,
    ensureSharedCallbackServer: callbackService.ensureSharedCallbackServer,
    refreshSession: sessionService.refresh,
    persistSessions: sessionService.persist,
    registerCallbacks: callbackService.register,
  }
}
