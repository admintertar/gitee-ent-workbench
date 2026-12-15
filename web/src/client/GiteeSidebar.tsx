/** Work-item session browser occupying DSH's native Workspace browsing region. */
import { useMemo, useState } from 'react'
import { IconArchiveOutlineRegular, IconCloseOutlineRegular, IconMailUnreadOutlineRegular, IconPinFillRegular, IconPinOutlineRegular, IconSearchOutlineRegular, IconUnarchiveOutlineRegular, StateDot, Tag, Tooltip, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { cx } from './cx.ts'
import type { NS } from './locales.ts'
import type { WorkItemCategory, WorkItemSessionSummary, WorkItemSummary } from './types.ts'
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
  & PropsRenderFactories
  & PropsLocale<typeof NS>
  & InjectFace<WorkbenchSlotInjected>

function WorkItemSessionRow({ session, workItem, savedSummary, workItemId, selected, running, unread, failed, store, bridge, t, useWorkspaces, useSessionAccess, renderFactorySlot }: {
  readonly session: SessionSummary
  readonly workItem: WorkItemSummary | undefined
  readonly savedSummary: WorkItemSessionSummary | undefined
  readonly workItemId: string | undefined
  readonly selected: boolean
  readonly running: boolean
  readonly unread: boolean
  readonly failed: boolean
  readonly store: WorkbenchStore
  readonly bridge: WorkbenchBridge
  readonly t: GiteeSidebarProps['t']
  readonly useWorkspaces: GiteeSidebarProps['useWorkspaces']
  readonly useSessionAccess: GiteeSidebarProps['useSessionAccess']
  readonly renderFactorySlot: GiteeSidebarProps['renderFactorySlot']
}) {
  const archived = useWorkspaces(state => state.archivedSessionIds.includes(session.id))
  const pinned = useWorkspaces(state => state.pinnedSessionIds.includes(session.id))
  const archiveAllowed = useSessionAccess(session.id, archived ? 'workspace/unarchiveSession' : 'workspace/archiveSession')
  const pinAllowed = useSessionAccess(session.id, pinned ? 'workspace/unpinSession' : 'workspace/pinSession')
  const displayTitle = session.displayTitle ?? session.title ?? session.id
  const ident = workItem?.ident ?? savedSummary?.ident ?? workItemId
  const category = workItem?.category ?? savedSummary?.category
  const typeLabel = workItem?.typeLabel ?? savedSummary?.typeLabel
  const title = workItem?.title ?? savedSummary?.title
  const stateName = workItem?.stateName ?? savedSummary?.stateName
  const assigneeName = workItem?.assigneeName ?? savedSummary?.assigneeName
  return <li className={css.workItemRow}>
    <button type="button" className={cx(css.workItemCard, selected && css.workItemCardSelected, archived && css.workItemCardArchived)}
      disabled={archived}
      aria-current={selected ? 'page' : undefined}
      onClick={() => {
        if (workItem !== undefined) store.setSelectedWorkItemId(workItem.id)
        bridge.selectPanel(null)
        bridge.openSession(session.id)
      }}>
      <span className={css.workItemMain}>
        {ident !== undefined ? <span className={css.workItemTop}>
          <span className={css.workItemIdent}>{ident} · {displayTitle}</span>
          {typeLabel ? <Tag tone={categoryTone(category ?? 'other')}>{typeLabel}</Tag> : null}
        </span> : null}
        <span className={css.workItemTitle}>{title ?? displayTitle}</span>
      </span>
      <span className={css.workItemFoot}>
        <span>{stateName === undefined ? t('workItemSession') : assigneeName ? stateName + ' · ' + assigneeName : stateName}</span>
        {unread ? <span className={css.sessionUnread} title={t(failed ? 'sessionFailed' : 'sessionUnread')}
          aria-label={t(failed ? 'sessionFailed' : 'sessionUnread')}><IconMailUnreadOutlineRegular size={14} /></span> : null}
        {running ? <span className={css.workItemRunning} role="img" aria-label={t('sessionInProgress')} title={t('sessionInProgress')}>
          <StateDot state="ongoing" />
        </span> : null}
      </span>
    </button>
    <span className={css.rowActions} onClick={event => { event.stopPropagation() }}>
      {typeof renderFactorySlot === 'function' ? renderFactorySlot('contextMenu.button', {
        target: { kind: 'session', value: { sessionId: session.id, displayTitle } },
        label: t('workItemSessionActions', { name: displayTitle }),
        size: 'row',
      }) : null}
      {archiveAllowed ? <Tooltip label={t(archived ? 'workItemUnarchive' : 'workItemArchive')} side="bottom" align="end" delayMs={500} portal>
        <button type="button" className={css.iconButton} aria-label={t(archived ? 'workItemUnarchive' : 'workItemArchive')}
          onClick={() => { void (archived ? bridge.unarchiveSession(session.id) : bridge.archiveSession(session.id)).catch(() => undefined) }}>
          {archived ? <IconUnarchiveOutlineRegular size={14} /> : <IconArchiveOutlineRegular size={14} />}
        </button>
      </Tooltip> : null}
      {pinAllowed && !archived ? <Tooltip label={t(pinned ? 'workItemUnpin' : 'workItemPin')} side="bottom" align="end" delayMs={500} portal>
        <button type="button" className={cx(css.iconButton, pinned && css.pinnedAction)} aria-label={t(pinned ? 'workItemUnpin' : 'workItemPin')}
          onClick={() => { void (pinned ? bridge.unpinSession(session.id) : bridge.pinSession(session.id)).catch(() => undefined) }}>
          {pinned ? <IconPinFillRegular size={14} /> : <IconPinOutlineRegular size={14} />}
        </button>
      </Tooltip> : null}
    </span>
  </li>
}

export function GiteeSidebar({ wide, expandSidebar, store, bridge, t, useSessions, useSessionStatus, useWorkspaces, useSessionAccess, renderFactorySlot }: GiteeSidebarProps) {
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const snap = useWorkbenchSnapshot(store)
  const active = snap.phase === 'workbench' ? snap.activeProject : undefined
  const sessions = useSessions(list => list)
  const sessionStatuses = useSessionStatus(statuses => statuses)
  const pinnedSessionIds = useWorkspaces(state => state.pinnedSessionIds)
  const archivedSessionIds = useWorkspaces(state => state.archivedSessionIds)
  const rowState = useMemo(() => ({
    pinnedOrder: new Map(pinnedSessionIds.map((sessionId, index) => [sessionId, index])),
    archived: new Set(archivedSessionIds),
  }), [archivedSessionIds, pinnedSessionIds])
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
      return {
        session,
        workItemId,
        workItem: workItemId === undefined ? undefined : workItemById.get(workItemId),
        savedSummary: workItemId === undefined ? undefined : snap.workItemSessionSummaries[workItemId],
      }
    })
      .filter((item): item is NonNullable<typeof item> => item !== undefined)
      .filter(item => item.workItemId !== undefined)
      .sort((left, right) => {
        const leftArchived = rowState.archived.has(left.session.id)
        const rightArchived = rowState.archived.has(right.session.id)
        if (leftArchived !== rightArchived) return Number(leftArchived) - Number(rightArchived)
        if (!leftArchived) {
          const leftPinOrder = rowState.pinnedOrder.get(left.session.id)
          const rightPinOrder = rowState.pinnedOrder.get(right.session.id)
          const leftPinned = leftPinOrder !== undefined
          const rightPinned = rightPinOrder !== undefined
          if (leftPinned !== rightPinned) return Number(rightPinned) - Number(leftPinned)
          if (leftPinOrder !== undefined && rightPinOrder !== undefined && leftPinOrder !== rightPinOrder) {
            return leftPinOrder - rightPinOrder
          }
        }
        return Number(sessionStatuses.get(right.session.id)?.running === true)
          - Number(sessionStatuses.get(left.session.id)?.running === true)
      })
  }, [sessions.byId, sessions.ids, sessionStatuses, snap.workItemSessions, workItemById, rowState])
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
        {filteredSessions.length === 0 ? <li className={css.mutedText}>{query.trim() ? t('searchSessionsEmpty') : t('workItemSessionsEmpty')}</li> : filteredSessions.map(({ session, workItemId, workItem, savedSummary }) => {
          const selected = (session.retainedBy?.mainView ?? 0) > 0
          const status = sessionStatuses.get(session.id)
          const running = status?.running === true
          return <WorkItemSessionRow key={session.id} session={session} workItem={workItem} savedSummary={savedSummary} workItemId={workItemId}
            selected={selected} running={running} unread={status?.completionUnread === true} failed={status?.completionFailed === true} store={store} bridge={bridge} t={t}
            useWorkspaces={useWorkspaces} useSessionAccess={useSessionAccess} renderFactorySlot={renderFactorySlot} />
        })}
      </ul>
    </section>
  )
}
