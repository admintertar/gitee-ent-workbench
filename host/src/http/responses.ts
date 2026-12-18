/** No-store JSON responses and bounded request-body parsing. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { MAX_REQUEST_BYTES } from '../config.ts'

/** Shared no-store JSON response and bounded request-body helpers. */

/** 统一响应格式并阻止浏览器缓存用户数据。 */
export function sendJson(response: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  })
  response.end(JSON.stringify(value))
}

export function sendError(response: ServerResponse, status: number, code: string, message: string, headers: Record<string, string> = {}): void {
  sendJson(response, status, { error: { code, message } }, headers)
}

export function sendMethodNotAllowed(response: ServerResponse, method: string): void {
  sendJson(response, 405, {
    error: { code: 'method-not-allowed', message: '该接口不支持此请求方法。' },
  }, { Allow: method })
}

/** 逐块检查大小上限，路由负责校验 JSON 对象中的业务字段。 */
export async function readJson(request: IncomingMessage): Promise<Record<string, unknown> | null> {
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
