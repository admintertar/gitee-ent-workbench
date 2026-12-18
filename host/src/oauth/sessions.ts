/** 管理 OAuth 会话加载、串行持久化、过期刷新和浏览器 cookie。 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import { MCP_CREDENTIAL, OAUTH_SESSION_CREDENTIAL, SESSION_COOKIE, WEB_SESSION_COOKIE_TTL_SECONDS } from '../config.ts'
import { refreshOAuthToken, safeHttpUrl } from '../gitee/api.ts'
import type { ResolvedMcpCredential } from '../gitee/types.ts'
import { parseCookies } from '../http/cookies.ts'
import { sendError } from '../http/responses.ts'
import type { OAuthSession, PersistedOAuthSessions } from './types.ts'

export type OAuthSessionMap = Map<string, OAuthSession>

/** 会话服务提供统一的读写、刷新和 HTTP 鉴权方法。 */
export interface OAuthSessionService {
  readonly sessions: OAuthSessionMap
  readonly dirty: boolean
  readonly persist: () => Promise<void>
  readonly refresh: (id: string) => Promise<boolean>
  readonly refreshDue: () => Promise<void>
  readonly findById: (id: string) => Promise<{ id: string; session: OAuthSession } | undefined>
  readonly renewCookie: (request: IncomingMessage, found: { id: string; session: OAuthSession } | undefined) => Record<string, string>
  readonly sessionFor: (request: IncomingMessage, peer?: PeerScope) => Promise<{ id: string; session: OAuthSession } | undefined>
  readonly requireSession: (request: IncomingMessage, response: ServerResponse, peer?: PeerScope) => Promise<OAuthSession | undefined>
  readonly requireMcpToken: (response: ServerResponse) => Promise<ResolvedMcpCredential | undefined>
}

/** 恢复经过格式校验的会话，并移除损坏、已过期且不可刷新的旧记录。 */
export async function loadOAuthSessions(ctx: Context, sessions: OAuthSessionMap): Promise<boolean> {
  const persisted = await ctx.credentials.resolve(OAUTH_SESSION_CREDENTIAL)
  let needsCleanup = false
  if (persisted !== undefined) {
    try {
      const value = JSON.parse(persisted.value) as Partial<PersistedOAuthSessions>
      if (value.version !== 1 || !Array.isArray(value.sessions)) throw new Error('Invalid OAuth session record')
      for (const entry of value.sessions) {
        if (typeof entry?.id !== 'string' || (entry.id !== 'desktop' && !/^[A-Za-z0-9_-]{32,}$/.test(entry.id))) {
          needsCleanup = true
          continue
        }
        const session = entry.session
        if (typeof session?.accessToken !== 'string' || session.accessToken.length === 0
          || !Number.isFinite(session.expiresAt) || typeof session.user?.login !== 'string'
          || (typeof session.user.id !== 'number' && typeof session.user.id !== 'string')
          || (entry.id === 'desktop') !== (session.desktop === true)) {
          needsCleanup = true
          continue
        }
        if (session.expiresAt <= Date.now() && typeof session.refreshToken !== 'string') {
          needsCleanup = true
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
      needsCleanup = true
    }
  }
  return needsCleanup
}

/** 创建负责会话生命周期的服务，不改变调用方共享的会话 Map。 */
export function createOAuthSessionService(
  ctx: Context,
  sessions: OAuthSessionMap,
  options: {
    readonly secureCookie: boolean
    readonly isDesktopRequest: (request: IncomingMessage, peer?: PeerScope) => boolean
  },
): OAuthSessionService {
  let persistence = Promise.resolve()
  let sessionsDirty = false
  const refreshes = new Map<string, Promise<boolean>>()
  const persist = async (): Promise<void> => {
    // 快照在队列轮到当前写入时生成，避免并发写入覆盖较新的 Map 状态。
    const write = persistence.then(async () => {
      const snapshot: PersistedOAuthSessions = {
        version: 1,
        sessions: Array.from(sessions, ([id, session]) => ({ id, session })),
      }
      if (snapshot.sessions.length === 0) await ctx.credentials.unset(OAUTH_SESSION_CREDENTIAL)
      else await ctx.credentials.set(OAUTH_SESSION_CREDENTIAL, JSON.stringify(snapshot))
    })
    persistence = write.catch(() => {})
    try {
      await write
      sessionsDirty = false
    } catch (error) {
      sessionsDirty = true
      throw error
    }
  }

  /** 对每个会话合并同时发生的刷新，并拒绝覆盖已被注销或替换的记录。 */
  const refresh = async (id: string): Promise<boolean> => {
    const pending = refreshes.get(id)
    if (pending !== undefined) return pending
    const session = sessions.get(id)
    if (session === undefined || session.refreshToken === undefined) return false
    const operation = (async () => {
      let grant: Awaited<ReturnType<typeof refreshOAuthToken>>
      try { grant = await refreshOAuthToken(session.refreshToken!) } catch { return false }
      if (grant === undefined || sessions.get(id) !== session) {
        if (sessions.get(id) === session && session.expiresAt <= Date.now()) {
          sessions.delete(id)
          await persist().catch(() => {})
        }
        return false
      }
      sessions.set(id, {
        ...session,
        accessToken: grant.accessToken,
        ...(grant.refreshToken === undefined ? {} : { refreshToken: grant.refreshToken }),
        issuedAt: grant.issuedAt,
        expiresInMs: grant.expiresInMs,
        expiresAt: grant.issuedAt + grant.expiresInMs,
      })
      try { await persist() } catch { /* 内存中的新令牌保留，清理定时器会重试持久化。 */ }
      return true
    })()
    refreshes.set(id, operation)
    try { return await operation }
    finally { if (refreshes.get(id) === operation) refreshes.delete(id) }
  }

  /** 在令牌半生命周期刷新，并清理刷新失败且已失效的会话。 */
  const refreshDue = async (): Promise<void> => {
    const now = Date.now()
    let changed = false
    for (const [id, session] of sessions) {
      const refreshAt = session.issuedAt !== undefined && session.expiresInMs !== undefined
        ? session.issuedAt + session.expiresInMs / 2
        : session.expiresAt
      if (session.refreshToken !== undefined && (now >= refreshAt || session.expiresAt <= now)) {
        const refreshed = await refresh(id)
        if (!refreshed && session.expiresAt <= Date.now() && sessions.get(id) === session) {
          sessions.delete(id)
          changed = true
        }
      }
    }
    if (changed) await persist()
  }

  /** 验证会话有效期，必要时刷新并移除最终过期记录。 */
  const findById = async (id: string): Promise<{ id: string; session: OAuthSession } | undefined> => {
    let session = sessions.get(id)
    if (session === undefined) return undefined
    const now = Date.now()
    const refreshDueNow = session.refreshToken !== undefined && (session.expiresAt <= now
      || (session.issuedAt !== undefined && session.expiresInMs !== undefined
        && now >= session.issuedAt + session.expiresInMs / 2))
    if (refreshDueNow) {
      await refresh(id)
      session = sessions.get(id)
      if (session === undefined) return undefined
    }
    if (session.expiresAt <= Date.now()) {
      sessions.delete(id)
      await persist()
      return undefined
    }
    return { id, session }
  }

  /** 仅续期与当前请求 cookie 完全匹配的 Web 会话。 */
  const renewCookie = (request: IncomingMessage, found: { id: string; session: OAuthSession } | undefined): Record<string, string> => {
    if (found === undefined || found.id === 'desktop') return {}
    const currentCookie = parseCookies(request.headers.cookie)[SESSION_COOKIE]
    if (currentCookie !== found.id) return {}
    return {
      'Set-Cookie': `${SESSION_COOKIE}=${found.id}; Path=/gitee-ent-workbench; HttpOnly; SameSite=Lax; Max-Age=${String(WEB_SESSION_COOKIE_TTL_SECONDS)}${options.secureCookie ? '; Secure' : ''}`,
    }
  }

  /** Desktop 使用 Host 认证并优先取得固定会话，Web 则使用 session cookie。 */
  const sessionFor = async (request: IncomingMessage, peer?: PeerScope): Promise<{ id: string; session: OAuthSession } | undefined> => {
    if (options.isDesktopRequest(request, peer)) {
      const desktop = Array.from(sessions).find(([, session]) => session.desktop === true)
      if (desktop !== undefined) {
        const [id] = desktop
        const found = await findById(id)
        if (found !== undefined) return found
      }
    }
    const id = parseCookies(request.headers.cookie)[SESSION_COOKIE]
    if (!id || id === 'desktop') return undefined
    return findById(id)
  }

  /** 将缺少 Gitee 会话的请求转换为统一的 401 API 响应。 */
  const requireSession = async (request: IncomingMessage, response: ServerResponse, peer?: PeerScope): Promise<OAuthSession | undefined> => {
    const found = await sessionFor(request, peer)
    if (found !== undefined) {
      const renewal = renewCookie(request, found)['Set-Cookie']
      if (renewal !== undefined) response.setHeader('Set-Cookie', renewal)
      return found.session
    }
    sendError(response, 401, 'gitee-unauthorized', '请先使用 Gitee 授权。')
    return undefined
  }

  /** 从 Host 凭据库取得 MCP token，缺失时返回可操作的 409。 */
  const requireMcpToken = async (response: ServerResponse): Promise<ResolvedMcpCredential | undefined> => {
    const configured = await ctx.credentials.resolve(MCP_CREDENTIAL)
    if (configured !== undefined) return { value: configured.value }
    sendError(response, 409, 'mcp-token-required', '请先配置 Gitee 企业 MCP 令牌。')
    return undefined
  }

  return {
    sessions,
    get dirty() { return sessionsDirty },
    persist,
    refresh,
    refreshDue,
    findById,
    renewCookie,
    sessionFor,
    requireSession,
    requireMcpToken,
  }
}
