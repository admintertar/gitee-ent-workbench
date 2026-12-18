import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import type { OAuthFlow, OAuthSession } from '../oauth/types.ts'
import type { WorkItemRouteRuntime } from './work-item-sessions.ts'

/** Shared Host state and services available to each API feature route. */
export interface ApiRuntime extends WorkItemRouteRuntime {
  readonly ensureSshAgent: () => Promise<unknown>
  readonly flows: Map<string, OAuthFlow>
  readonly sessions: Map<string, OAuthSession>
  /** 入口通过 getter/setter 与 loopback OAuth 回调共享最新的 Desktop 结果。 */
  desktopOAuthResult: 'success' | 'failed' | undefined
  /** Web 本机访问与 Desktop 共用的回调来源。 */
  readonly sharedCallbackOrigin: string
  readonly secureCookie: boolean
  readonly sessionFor: (request: IncomingMessage, peer?: PeerScope) => Promise<{ id: string; session: OAuthSession } | undefined>
  readonly requireSession: (request: IncomingMessage, response: ServerResponse, peer?: PeerScope) => Promise<OAuthSession | undefined>
  readonly requireMcpToken: (response: ServerResponse) => Promise<{ readonly value: string } | undefined>
  readonly sessionCookieRenewal: (request: IncomingMessage, found: { id: string; session: OAuthSession } | undefined) => Record<string, string>
  readonly isDesktopRequest: (request: IncomingMessage, peer?: PeerScope) => boolean
  readonly ensureSharedCallbackServer: () => Promise<void>
  readonly refreshSession: (id: string) => Promise<boolean>
  readonly persistSessions: () => Promise<void>
}
