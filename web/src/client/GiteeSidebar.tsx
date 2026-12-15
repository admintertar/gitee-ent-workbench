/** Work-item session browser occupying DSH's native Workspace browsing region. */
import { useMemo, useState } from 'react'
import { IconCloseOutlineRegular, IconSearchOutlineRegular, StateDot, Tag, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { cx } from './cx.ts'
import type { NS } from './locales.ts'
import type { WorkItemCategory, WorkItemSummary } from './types.ts'
import {
  useWorkbenchSnapshot,
  type WorkbenchBridge,
  type WorkbenchStore,
} from './workbenchStore.ts'
import css from './GiteeSidebar.module.css'

export interface WorkbenchSlotInjected {
  readonly store: WorkbenchStore
  readonly bridge: WorkbenchBridge
}

function categoryTone(category: WorkItemCategory): TagTone {
  switch (category) {
    case 'requirement': return 'info'
    case 'bug': return 'danger'
    case 'task': return 'success'
    case 'other': return 'neutral'
  }
}

export type GiteeSidebarProps =
  & PropsRuntime<'sidebar.workspaces'>
  & PropsLocale<typeof NS>
  & InjectFace<WorkbenchSlotInjected>

export function GiteeSidebar({ wide, expandSidebar, store, bridge, t, useSessions, useSessionStatus }: GiteeSidebarProps) {
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const snap = useWorkbenchSnapshot(store)
  const active = snap.phase === 'workbench' ? snap.activeProject : undefined
  const sessions = useSessions(list => list)
  const sessionStatuses = useSessionStatus(statuses => statuses)
  const workItemById = useMemo(() => {
    const items = snap.issuePageCache.flatMap(entry => entry.snapshot.issues)
    const latest = new Map<string, WorkItemSummary>()
    for (const item of items) latest.set(String(item.id), item)
    return latest
  }, [snap.issuePageCache])
  const workItemSessions = useMemo(() => {
    const workItemBySessionId = new Map(Object.entries(snap.workItemSessions)
      .flatMap(([workItemId, sessionIds]) => sessionIds.map(sessionId => [sessionId, workItemId] as const)))
    return sessions.ids.map(sessionId => {
      const session = sessions.byId[sessionId]
      if (session === undefined) return undefined
      const workItemId = workItemBySessionId.get(sessionId)
      return { session, workItemId, workItem: workItemId === undefined ? undefined : workItemById.get(workItemId) }
    })
      .filter((item): item is NonNullable<typeof item> => item !== undefined)
      .sort((left, right) => Number(sessionStatuses.get(right.session.id)?.running === true)
        - Number(sessionStatuses.get(left.session.id)?.running === true))
  }, [sessions.byId, sessions.ids, sessionStatuses, snap.workItemSessions, workItemById])
  const filteredSessions = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase()
    if (normalizedQuery === '') return workItemSessions
    return workItemSessions.filter(({ session, workItem, workItemId }) => [
      session.displayTitle,
      session.title,
      session.id,
      workItem?.ident,
      workItem?.title,
      workItem?.stateName,
      workItem?.assigneeName,
      workItemId,
    ].some(value => value?.toLocaleLowerCase().includes(normalizedQuery)))
  }, [query, workItemSessions])
  if (active === undefined) return null

  if (!wide) return <div className={css.collapsedSearch}>
    <button type="button" className={css.sessionHeaderButton} aria-label={t('searchSessions')}
      title={t('searchSessions')} onClick={expandSidebar}>
      <IconSearchOutlineRegular size={18} />
    </button>
  </div>

  return (
    <section className={css.sidebar} aria-label={t('workItemSessionsTitle')} data-gitee-workbench-sidebar="">
      <header className={css.sessionHeader}>
        {searchOpen ? <>
          <input autoFocus className={css.sessionSearch} type="search" value={query}
            onChange={event => { setQuery(event.target.value) }}
            onKeyDown={event => {
              if (event.key !== 'Escape') return
              setQuery('')
              setSearchOpen(false)
            }}
            placeholder={t('searchSessions')} aria-label={t('searchSessions')} />
          <button type="button" className={css.sessionHeaderButton} aria-label={t('closeSessionSearch')}
            title={t('closeSessionSearch')} onClick={() => { setQuery(''); setSearchOpen(false) }}>
            <IconCloseOutlineRegular size={16} />
          </button>
        </> : <>
          <span className={css.sessionHeaderTitle}>{t('workItemSessionsTitle')}</span>
          <button type="button" className={css.sessionHeaderButton} aria-label={t('searchSessions')}
            title={t('searchSessions')} onClick={() => { setSearchOpen(true) }}>
            <IconSearchOutlineRegular size={18} />
          </button>
        </>}
      </header>
      <ul className={css.workItemList} aria-label={t('workItemSessionsTitle')} data-sidebar-list-area="">
        {filteredSessions.length === 0 ? <li className={css.mutedText}>{query.trim() ? t('searchSessionsEmpty') : t('workItemSessionsEmpty')}</li> : filteredSessions.map(({ session, workItemId, workItem }) => {
          const selected = (session.retainedBy?.mainView ?? 0) > 0
          const running = sessionStatuses.get(session.id)?.running === true
          return <li key={session.id}>
            <button type="button" className={cx(css.workItemCard, selected && css.workItemCardSelected)}
              aria-current={selected ? 'page' : undefined}
              onClick={() => {
                if (workItem !== undefined) store.setSelectedWorkItemId(workItem.id)
                bridge.selectPanel(null)
                bridge.openSession(session.id)
              }}>
              <span className={css.workItemMain}>
                {workItem !== undefined || workItemId !== undefined ? <span className={css.workItemTop}>
                  <span className={css.workItemIdent}>{workItem?.ident ?? workItemId}</span>
                  {workItem?.typeLabel ? <Tag tone={categoryTone(workItem.category)}>{workItem.typeLabel}</Tag> : null}
                </span> : null}
                <span className={css.workItemTitle}>{workItem?.title ?? session.displayTitle ?? session.title ?? session.id}</span>
              </span>
              <span className={css.workItemFoot}>
                <span>{workItem === undefined
                  ? t('workItemSession')
                  : workItem.assigneeName ? `${workItem.stateName} · ${workItem.assigneeName}` : workItem.stateName}</span>
                {running ? <span className={css.workItemRunning} role="img" aria-label={t('sessionInProgress')} title={t('sessionInProgress')}>
                  <StateDot state="ongoing" />
                </span> : null}
              </span>
            </button>
          </li>
        })}
      </ul>
    </section>
  )
}
