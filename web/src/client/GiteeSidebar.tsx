/** Gitee work-item browser occupying DSH's native Workspace browsing region. */
import { useEffect, useMemo, useRef } from 'react'
import {
  IconRefreshOutlineRegular,
  IconSearchOutlineRegular,
  Input,
  StateDot,
  SegmentedTabs,
  Tag,
  Tooltip,
  type SegmentedTab,
  type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { cx } from './cx.ts'
import type { NS } from './locales.ts'
import type { WorkItemCategory } from './types.ts'
import {
  useWorkbenchSnapshot,
  type WorkbenchBridge,
  type WorkbenchStore,
  type WorkItemFilter,
} from './workbenchStore.ts'
import css from './GiteeSidebar.module.css'

export interface WorkbenchSlotInjected {
  readonly store: WorkbenchStore
  readonly bridge: WorkbenchBridge
}

export type GiteeSidebarProps =
  & PropsRuntime<'sidebar.workspaces'>
  & PropsLocale<typeof NS>
  & InjectFace<WorkbenchSlotInjected>

function categoryTone(category: WorkItemCategory): TagTone {
  switch (category) {
    case 'requirement':
      return 'info'
    case 'bug':
      return 'danger'
    case 'task':
      return 'success'
    case 'other':
      return 'neutral'
  }
}

export function GiteeSidebar({ wide, expandSidebar, store, bridge, t, useSessionStatus }: GiteeSidebarProps) {
  const snap = useWorkbenchSnapshot(store)
  const active = snap.phase === 'workbench' ? snap.activeProject : undefined
  const issueListRef = useRef<HTMLUListElement>(null)
  const searchTimerRef = useRef<number | undefined>(undefined)
  const inputRef = useRef<HTMLInputElement>(null)
  const issues = snap.issuePage?.issues ?? []
  const totalCount = snap.issueQuery.trim()
    ? snap.issuePage?.totalCount ?? issues.length
    : snap.projectData?.overview?.totalCount ?? snap.issuePage?.totalCount ?? issues.length
  const categoryCounts = snap.projectData?.overview?.categoryCounts
  const hasMorePages = snap.issuePage?.hasMore ?? false
  const isLoadingIssues = snap.busyAction === 'issues-page' || snap.busyAction === 'issues-search'
  const isRefreshing = snap.busyAction === 'load-project' || snap.busyAction === 'refresh' || isLoadingIssues
  const filteredIssues = useMemo(() => {
    const query = snap.issueQuery.trim().toLowerCase()
    return issues.filter((item) => {
      if (!query) return true
      return item.title.toLowerCase().includes(query)
        || item.ident.toLowerCase().includes(query)
        || item.stateName.toLowerCase().includes(query)
    })
  }, [issues, snap.categoryFilter, snap.issueQuery])

  const selectedId = useMemo(
    () => filteredIssues.find(item => item.id === snap.selectedWorkItemId)?.id,
    [filteredIssues, snap.selectedWorkItemId],
  )
  const sessionStatuses = useSessionStatus(statuses => statuses)

  useEffect(() => {
    if (!active || snap.phase !== 'workbench') return
    if (searchTimerRef.current !== undefined) window.clearTimeout(searchTimerRef.current)
    const query = snap.issueQuery.trim()
    if (!query && snap.issuePage !== undefined) return
    searchTimerRef.current = window.setTimeout(() => { void store.searchIssues(query) }, query ? 300 : 0)
    return () => {
      if (searchTimerRef.current !== undefined) window.clearTimeout(searchTimerRef.current)
    }
  }, [active?.program.id, snap.categoryFilter, snap.issueQuery, snap.phase, store])

  useEffect(() => {
    const list = issueListRef.current
    if (!list) return
    const loadAtScrollEnd = () => {
      if (list.scrollHeight <= list.clientHeight) return
      const nearEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 120
      if (nearEnd && hasMorePages && !isRefreshing) void store.loadMoreIssues()
    }
    list.addEventListener('scroll', loadAtScrollEnd)
    loadAtScrollEnd()
    return () => list.removeEventListener('scroll', loadAtScrollEnd)
  }, [filteredIssues.length, issues.length, hasMorePages, isRefreshing, store])

  const tabs: [SegmentedTab<WorkItemFilter>, ...SegmentedTab<WorkItemFilter>[]] = [
    { value: 'all', label: `${t('filterAll')}(${totalCount})`, id: 'gw-side-all', panelId: 'gw-side-items' },
    {
      value: 'requirement',
      label: categoryCounts === undefined ? t('filterRequirement') : `${t('filterRequirement')}(${categoryCounts.requirement})`,
      id: 'gw-side-req',
      panelId: 'gw-side-items',
    },
    {
      value: 'task',
      label: categoryCounts === undefined ? t('filterTask') : `${t('filterTask')}(${categoryCounts.task})`,
      id: 'gw-side-task',
      panelId: 'gw-side-items',
    },
    {
      value: 'bug',
      label: categoryCounts === undefined ? t('filterBug') : `${t('filterBug')}(${categoryCounts.bug})`,
      id: 'gw-side-bug',
      panelId: 'gw-side-items',
    },
  ]
  if (active === undefined) return null

  if (!wide) {
    return (
      <div className={css.collapsedSearch}>
        <Tooltip label={t('searchWorkItems')} side="right" portal>
          <button type="button" className={css.collapsedSearchButton} aria-label={t('searchWorkItems')} onClick={() => {
            expandSidebar()
            window.setTimeout(() => { inputRef.current?.focus() }, 220)
          }}>
            <IconSearchOutlineRegular size={18} />
          </button>
        </Tooltip>
      </div>
    )
  }

  return (
    <section className={css.sidebar} aria-label={t('panel')} data-gitee-workbench-sidebar="">
      <div className={css.projectHeader}>
        <span className={css.projectName} title={`${active.enterprise.name} / ${active.program.name}`}>
          {active.program.name}
        </span>
        <button
          type="button"
          className={css.statusButton}
          aria-label={isRefreshing ? t('refreshing') : t('refreshData')}
          title={isRefreshing ? t('refreshing') : t('refreshData')}
          disabled={isRefreshing}
          onClick={() => { void store.refreshActiveProject() }}
        >
          <IconRefreshOutlineRegular size={13} />
        </button>
      </div>
      <div className={css.workItemsHeader}>
        <div className={css.sectionHead}>
          <span className={css.sectionLabel}>{t('navWorkItems')}</span>
          <span className={css.mutedText}>{`${issues.length}/${totalCount}`}</span>
        </div>
        <SegmentedTabs
          size="sm"
          items={tabs}
          value={snap.categoryFilter}
          onChange={store.setCategoryFilter}
          label={t('navWorkItems')}
          className={css.workItemTabs}
        />
        <Input
          ref={inputRef}
          icon={<IconSearchOutlineRegular size={14} />}
          value={snap.issueQuery}
          onChange={event => { store.setIssueQuery(event.target.value) }}
          placeholder={t('searchWorkItems')}
          aria-label={t('searchWorkItems')}
        />
      </div>

      <ul
        ref={issueListRef}
        id="gw-side-items"
        className={css.workItemList}
        role="listbox"
        aria-label={t('navWorkItems')}
        data-sidebar-list-area=""
      >
        {snap.busyAction === 'issues-search' && filteredIssues.length === 0 ? (
          <li className={css.mutedText} style={{ padding: '16px 8px', textAlign: 'center' }} role="status">
            {t('searchingWorkItems')}
          </li>
        ) : filteredIssues.length === 0 ? (
          <li className={css.mutedText} style={{ padding: '16px 8px', textAlign: 'center' }}>
            {t('workItemsEmpty')}
          </li>
        ) : (
          filteredIssues.map((item) => {
            const selected = selectedId === item.id
            const sessionId = snap.workItemSessions[String(item.id)]
            return (
              <li
                key={item.id}
                role="option"
                aria-selected={selected}
                tabIndex={0}
                className={cx(css.workItemCard, selected && css.workItemCardSelected)}
                onClick={() => {
                  store.setSelectedWorkItemId(item.id)
                  bridge.selectPanel(null)
                  bridge.openRightbar(true, false)
                  void store.openWorkItemSession(item.id).catch((error: unknown) => {
                    store.setError({
                      status: 0,
                      code: 'work-item-session-failed',
                      message: error instanceof Error ? error.message : '打开工作项会话失败。',
                      kind: 'network',
                    })
                  })
                }}
                onKeyDown={event => {
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.preventDefault()
                  store.setSelectedWorkItemId(item.id)
                  bridge.selectPanel(null)
                  bridge.openRightbar(true, false)
                  void store.openWorkItemSession(item.id).catch((error: unknown) => {
                    store.setError({
                      status: 0,
                      code: 'work-item-session-failed',
                      message: error instanceof Error ? error.message : '打开工作项会话失败。',
                      kind: 'network',
                    })
                  })
                }}
              >
                <div className={css.workItemSelect}>
                  <div className={css.workItemTop}>
                    <span className={css.workItemIdent}>{item.ident}</span>
                    <Tag tone={categoryTone(item.category)}>{item.typeLabel}</Tag>
                  </div>
                  <span className={css.workItemTitle}>{item.title}</span>
                </div>
                <div className={css.workItemFoot}>
                  <span>{item.assigneeName ? `${item.stateName} · ${item.assigneeName}` : item.stateName}</span>
                  {sessionId !== undefined && sessionStatuses.get(sessionId)?.running
                    ? <span className={css.workItemRunning} role="img" aria-label="会话进行中" title="会话进行中">
                        <StateDot state="ongoing" />
                      </span>
                    : null}
                </div>
              </li>
            )
          })
        )}
        {snap.busyAction === 'issues-page' ? (
          <li className={css.mutedText} style={{ padding: '12px 8px', textAlign: 'center' }} role="status">
            {t('loadingMoreWorkItems')}
          </li>
        ) : null}
      </ul>
    </section>
  )
}
