/** Handle Gitee SSH key read and generation endpoints. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createGiteeSshKey, readGiteeSshKey } from '../ssh-key.ts'
import { sendJson, sendError, sendMethodNotAllowed } from '../http/responses.ts'
import type { ApiRuntime } from './runtime.ts'

/** SSH 路径在此完成方法校验，异常由 API 入口转换为本机身份提示。 */
export async function handleSshKeyRoute(
  runtime: ApiRuntime,
  request: IncomingMessage,
  response: ServerResponse,
  segments: readonly string[],
): Promise<boolean> {
  const { ctx, ensureSshAgent } = runtime
  if (segments.length === 1 && segments[0] === 'ssh-key') {
    if (request.method === 'GET') {
      if (process.platform === 'win32') {
        sendJson(response, 200, { supported: false, configured: false, publicKey: null })
        return true
      }
      const sshKey = await readGiteeSshKey(ctx)
      sendJson(response, 200, { configured: sshKey !== undefined, publicKey: sshKey?.publicKey ?? null })
      return true
    }
    if (request.method === 'POST') {
      if (process.platform === 'win32') {
        sendError(response, 501, 'ssh-key-unsupported', '当前系统暂不支持插件托管 SSH 密钥。')
        return true
      }
      const sshKey = await createGiteeSshKey(ctx)
      await ensureSshAgent()
      sendJson(response, 200, { configured: true, publicKey: sshKey.publicKey })
      return true
    }
    sendMethodNotAllowed(response, 'GET, POST')
    return true
  }
  return false
}
