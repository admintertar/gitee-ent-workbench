/** Safe display helpers for work-item detail records. */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from '../../locales.ts'
import css from './GiteeWorkItemsPage.module.css'

/** Read a nested string defensively because Gitee detail payloads are loosely shaped. */
export function detailString(value: Record<string, unknown> | undefined, ...keys: string[]): string | undefined {
  let current: unknown = value
  for (const key of keys) {
    if (typeof current !== 'object' || current === null || !(key in current)) return undefined
    current = (current as Record<string, unknown>)[key]
  }
  return typeof current === 'string' && current.length > 0 ? current : undefined
}

export function detailStrings(value: unknown, objectKeys: readonly string[] = ['name', 'title']): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(item => {
    if (typeof item === 'string') return [item]
    if (typeof item !== 'object' || item === null) return []
    const record = item as Record<string, unknown>
    for (const key of objectKeys) if (typeof record[key] === 'string') return [record[key] as string]
    return []
  })
}

/** Accept the array and `{ data: [...] }` shapes returned by Gitee detail endpoints. */
function recordArray(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
  if (typeof value === 'object' && value !== null && 'data' in value) return recordArray((value as { data: unknown }).data)
  return []
}

/** Use loaded records when available, otherwise fall back to the API-provided count. */
export function countItems(value: unknown, fallback?: unknown): number {
  const records = recordArray(value)
  if (records.length > 0) return records.length
  return typeof fallback === 'number' && Number.isSafeInteger(fallback) && fallback >= 0 ? fallback : 0
}

export function DetailField({ label, value }: { readonly label: string; readonly value: string | undefined }) {
  return <div className={css.detailField}><dt>{label}</dt><dd>{value || '—'}</dd></div>
}

/** Render Gitee's several list wrappers through the same compact detail-record view. */
export function DetailRecords({ value, emptyLabel }: { readonly value: unknown; readonly emptyLabel: string }) {
  const records = recordArray(value)
  if (records.length === 0) return <div className={css.detailEmpty}>{emptyLabel}</div>
  return <ul className={css.detailRecords}>{records.map((record, index) => {
    const title = detailString(record, 'title') ?? detailString(record, 'name') ?? detailString(record, 'ident') ?? detailString(record, 'content') ?? '—'
    const subtitle = detailString(record, 'state', 'title') ?? detailString(record, 'author', 'name') ?? detailString(record, 'created_at')
    const url = safeDetailUrl(detailString(record, 'html_url') ?? detailString(record, 'url') ?? detailString(record, 'download_url'))
    return <li key={String(record.id ?? record.uuid ?? index)}>
      <div><strong>{title}</strong>{subtitle ? <span>{subtitle}</span> : null}</div>
      {url ? <a href={url} target="_blank" rel="noopener noreferrer">↗</a> : null}
    </li>
  })}</ul>
}

/** Detail records can contain user-provided links, so only expose standard web URLs. */
function safeDetailUrl(value: string | undefined): string | undefined {
  if (!value) return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : undefined
  } catch {
    return undefined
  }
}

/** Render timestamps consistently and preserve source text if a Gitee date is malformed. */
export function formatDate(value: string | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

export function formatDateRange(start: string | undefined, end: string | undefined): string {
  if (!start && !end) return '—'
  if (!start) return formatDate(end)
  if (!end) return formatDate(start)
  return formatDate(start) + ' – ' + formatDate(end)
}

export function relativeSessionTime(timestamp: number, t: PropsLocale<typeof NS>['t']): string {
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000))
  if (elapsedMinutes < 1) return t('sessionTimeJustNow')
  if (elapsedMinutes < 60) return t('sessionTimeMinutes', { n: elapsedMinutes })
  const elapsedHours = Math.floor(elapsedMinutes / 60)
  if (elapsedHours < 24) return t('sessionTimeHours', { n: elapsedHours })
  return t('sessionTimeDays', { n: Math.floor(elapsedHours / 24) })
}
