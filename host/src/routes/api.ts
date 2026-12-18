/** Apply shared authorization, dispatch feature routes, and normalize API failures. */
import { API_PREFIX, SESSION_COOKIE } from '../config.ts'
import { asApiFailure } from '../gitee/api.ts'
import { requireOwner, sameOriginRequest } from '../http/security.ts'
import { clearCookie } from '../http/cookies.ts'
import { sendError, sendMethodNotAllowed } from '../http/responses.ts'
import { pathSegments } from '../http/parsing.ts'
import { handleOAuthRoute } from './oauth.ts'
import { handleSshKeyRoute } from './ssh-key.ts'
import { handleEnterpriseRoute } from './enterprise.ts'
import { handleWorkItemSessionRoute } from './work-item-sessions.ts'
import type { ApiRuntime } from './runtime.ts'

/** Register the authenticated API prefix and its shared cross-cutting checks. */
export function registerApiRoutes(runtime: ApiRuntime): () => void {
  const { ctx, sessionFor, sessions, persistSessions, isDesktopRequest, secureCookie } = runtime
  return ctx.webServer.register({
    kind: 'prefix',
    auth: 'required',
    path: API_PREFIX,
    handler: async (request, response, peer) => {
      // 所有功能路由共用 owner 与同源校验，避免拆分后遗漏访问边界。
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
        // 功能处理器匹配路径后返回 true，包括已写入错误响应的校验失败。
        if (await handleWorkItemSessionRoute(runtime, request, response, segments, requestUrl)) return
        if (await handleOAuthRoute(runtime, request, response, peer, origin, segments, requestUrl)) return
        if (await handleSshKeyRoute(runtime, request, response, segments)) return
        if (await handleEnterpriseRoute(runtime, request, response, peer, segments, requestUrl)) return
        if (request.method !== 'GET' && request.method !== 'POST' && request.method !== 'DELETE') {
          sendMethodNotAllowed(response, 'GET, POST, DELETE')
          return
        }
        sendError(response, 404, 'not-found', '未找到工作台接口。')
      } catch (error) {
        // SSH 保留本机身份相关提示，其他错误统一映射为 Gitee API 错误。
        if (segments.length === 1 && segments[0] === 'ssh-key') {
          const message = request.method === 'POST'
            ? '无法生成或启动本机 Gitee SSH 身份。请检查 DSH 凭证服务和 Unix socket 支持。'
            : '无法读取本机 Gitee SSH 公钥。'
          sendError(response, 500, 'ssh-key-unavailable', message)
          return
        }
        const failure = asApiFailure(error)
        if (failure.code === 'gitee-oauth-invalid') {
          const found = await sessionFor(request, peer)
          if (found !== undefined) {
            // Web 清理浏览器会话，Desktop 继续由 Host 认证识别其固定会话。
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
  })
}
