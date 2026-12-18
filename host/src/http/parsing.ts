/** Validated identifiers, page parameters, and route segments. */
import { API_PREFIX } from '../config.ts'

/** Gitee 企业和项目的标识均为正整数。 */
export function parseIdentifier(value: string): number | undefined {
  if (!/^\d+$/.test(value)) return undefined
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined
}

/** Apply a safe positive integer page value or retain the route's default. */
export function parsePage(value: string | null, fallback: number, maximum: number): number {
  if (value === null || !/^\d+$/.test(value)) return fallback
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback
}

/** 保留白名单字段的多值参数，避免透传任意客户端查询。 */
export function copyAllowedQuery(source: URLSearchParams, allowed: readonly string[]): URLSearchParams {
  const query = new URLSearchParams()
  for (const key of allowed) {
    for (const value of source.getAll(key)) query.append(key, value)
  }
  return query
}

export function listLength(payload: unknown): number {
  if (Array.isArray(payload)) return payload.length
  if (typeof payload !== 'object' || payload === null) return 0
  const record = payload as Record<string, unknown>
  if (Array.isArray(record.data)) return record.data.length
  if (Array.isArray(record.items)) return record.items.length
  if (Array.isArray(record.results)) return record.results.length
  return 0
}

export function listRecords(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload
  if (typeof payload !== 'object' || payload === null) return []
  const record = payload as Record<string, unknown>
  for (const key of ['data', 'items', 'results']) {
    if (Array.isArray(record[key])) return record[key] as unknown[]
  }
  return []
}

export function listTotalCount(payload: unknown): number | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined
  const record = payload as Record<string, unknown>
  const total = record.total_count ?? record.total
  const parsed = typeof total === 'number'
    ? total
    : typeof total === 'string' && /^\d+$/.test(total.trim())
      ? Number(total.trim())
      : undefined
  return parsed !== undefined && Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined
}

export function pathSegments(pathname: string): string[] | undefined {
  if (!pathname.startsWith(`${API_PREFIX}/`)) return undefined
  return pathname.slice(API_PREFIX.length + 1).split('/').map((part) => {
    try {
      return decodeURIComponent(part)
    } catch {
      return ''
    }
  })
}
