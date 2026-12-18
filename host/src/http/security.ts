/** Origin, callback, and owner checks for local Host routes. */
import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { GITEE_BASE } from '../config.ts'
import { sendError } from './responses.ts'

/** Validate browser origins, OAuth callbacks, and owner authority for Host routes. */
/** A local request may use another loopback host when protocol and port still match. */
export function sameOriginRequest(request: IncomingMessage, origin: string, protocol: 'http:' | 'https:'): boolean {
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

/** OAuth 导航先验证目标 Host，再限制跨站请求的访问方式。 */
export function trustedCallbackRequest(request: IncomingMessage, origin: string, protocol: 'http:' | 'https:'): boolean {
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
export function isLoopbackOrigin(origin: string): boolean {
  try {
    return new Set(['localhost', '127.0.0.1', '::1']).has(new URL(origin).hostname.replace(/^\[|\]$/g, '').toLowerCase())
  } catch {
    return false
  }
}

/** Normalize local Web return URLs to the same host that owns the callback cookies. */
export function normalizeLoopbackOrigin(origin: string): string {
  const url = new URL(origin)
  if (isLoopbackOrigin(origin)) url.hostname = '127.0.0.1'
  return url.origin
}

/** The WebServer itself can serve the shared callback when it owns the callback port. */
export function webServerOwnsSharedCallback(origin: string, sharedCallbackOrigin: string): boolean {
  try {
    return isLoopbackOrigin(origin)
      && new URL(origin).protocol === 'http:'
      && normalizeLoopbackOrigin(origin) === sharedCallbackOrigin
  } catch {
    return false
  }
}

export function safeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left)
  const rightBytes = Buffer.from(right)
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes)
}

export function requireOwner(peer: { readonly principal: { readonly kind: string } } | undefined, response: ServerResponse): boolean {
  if (peer?.principal.kind === 'owner') return true
  sendError(response, 403, 'forbidden', '需要 DSH owner 权限。')
  return false
}
