/** Gitee work-item browser occupying DSH's native Workspace browsing region. */
import { useCallback, useEffect, useMemo, useRef } from 'react'
import {
  IconRefreshOutlineRegular,
  IconSearchOutlineRegular,
  Input,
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
  type WorkbenchPhase,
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

function setupStepIndex(phase: WorkbenchPhase): number {
  switch (phase) {
    case 'booting':
    case 'oauth':
      return 0
    case 'enterprises':
      return 1
    case 'mcp-token':
    case 'programs':
      return 2
    case 'bind-directory':
    case 'recovering':
    case 'recovery-error':
      return 3
    case 'workbench':
      return 4
  }
}

export function GiteeSidebar({ wide, expandSidebar, store, bridge, t, useSectionScroller }: GiteeSidebarProps) {
  const snap = useWorkbenchSnapshot(store)
  const active = snap.phase === 'workbench' ? snap.activeProject : undefined
  const issueListRef = useRef<HTMLUListElement>(null)
  const searchTimerRef = useRef<number | undefined>(undefined)
  const inputRef = useRef<HTMLInputElement>(null)
  const { bindScrollerRef } = useSectionScroller()
  const bindIssueList = useCallback((node: HTMLUListElement | null) => {
    issueListRef.current = node
    bindScrollerRef(node)
  }, [bindScrollerRef])

  const issues = snap.issuePage?.issues ?? []
  const hasMorePages = snap.issuePage?.hasMore ?? false
  const isLoadingIssues = snap.busyAction === 'issues-page' || snap.busyAction === 'issues-search'
  const isRefreshing = snap.busyAction === 'refresh' || isLoadingIssues
  const isCached = Boolean(snap.issuePage?.cached ?? snap.projectData?.cached)
  const counts = useMemo(() => {
    let requirement = 0
    let task = 0
    let bug = 0
    for (const item of issues) {
      if (item.category === 'requirement') requirement += 1
      else if (item.category === 'task') task += 1
      else if (item.category === 'bug') bug += 1
    }
    return { all: issues.length, requirement, task, bug }
  }, [issues])

  const filteredIssues = useMemo(() => {
    const query = snap.issueQuery.trim().toLowerCase()
    return issues.filter((item) => {
      if (snap.categoryFilter !== 'all' && item.category !== snap.categoryFilter) return false
      if (!query) return true
      return item.title.toLowerCase().includes(query)
        || item.ident.toLowerCase().includes(query)
        || item.stateName.toLowerCase().includes(query)
    })
  }, [issues, snap.categoryFilter, snap.issueQuery])

  const selectedId = useMemo(
    () => (filteredIssues.find(item => item.id === snap.selectedWorkItemId) ?? filteredIssues[0])?.id,
    [filteredIssues, snap.selectedWorkItemId],
  )

  useEffect(() => {
    if (!active || snap.phase !== 'workbench') return
    if (searchTimerRef.current !== undefined) window.clearTimeout(searchTimerRef.current)
    const query = snap.issueQuery.trim()
    if (!query && snap.issuePage !== undefined) return
    searchTimerRef.current = window.setTimeout(() => { void store.searchIssues(query) }, query ? 300 : 0)
    return () => {
      if (searchTimerRef.current !== undefined) window.clearTimeout(searchTimerRef.current)
    }
  }, [active?.program.id, snap.issueQuery, snap.phase, store])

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
    { value: 'all', label: `${t('filterAll')}(${counts.all})`, id: 'gw-side-all', panelId: 'gw-side-items' },
    { value: 'requirement', label: `${t('filterRequirement')}(${counts.requirement})`, id: 'gw-side-req', panelId: 'gw-side-items' },
    { value: 'task', label: `${t('filterTask')}(${counts.task})`, id: 'gw-side-task', panelId: 'gw-side-items' },
    { value: 'bug', label: `${t('filterBug')}(${counts.bug})`, id: 'gw-side-bug', panelId: 'gw-side-items' },
  ]
  const currentStep = setupStepIndex(snap.phase)
  const steps = [
    t('oauthTitle'),
    t('enterpriseTitle'),
    `${t('mcpTitle')} / ${t('programTitle')}`,
    t('directoryTitle'),
  ]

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
    <section className={css.sidebar} aria-label={t('panel')}>
      {active === undefined ? (
        <div className={css.stepper}>
          {steps.map((label, idx) => (
            <div
              key={label}
              className={cx(
                css.stepItem,
                idx === currentStep && css.stepActive,
                idx < currentStep && css.stepDone,
              )}
            >
              <span className={css.stepNum}>{idx + 1}</span>
              <span>{label}</span>
            </div>
          ))}
        </div>
      ) : (
        <>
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
              <Tag tone={isCached ? 'neutral' : 'success'}>
                {isCached ? t('cacheBadgeCached') : t('cacheBadgeLive')}
              </Tag>
              <IconRefreshOutlineRegular size={13} />
            </button>
          </div>
          <div className={css.workItemsHeader}>
            <div className={css.sectionHead}>
              <span className={css.sectionLabel}>{t('navWorkItems')}</span>
              <span className={css.mutedText}>{snap.issueQuery.trim() ? `${filteredIssues.length}` : `${filteredIssues.length}/${issues.length}`}</span>
            </div>
            <SegmentedTabs
              size="sm"
              items={tabs}
              value={snap.categoryFilter}
              onChange={store.setCategoryFilter}
              label={t('navWorkItems')}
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
            ref={bindIssueList}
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
                return (
                  <li
                    key={item.id}
                    role="option"
                    aria-selected={selected}
                    className={cx(css.workItemCard, selected && css.workItemCardSelected)}
                  >
                    <button
                      type="button"
                      className={css.workItemSelect}
                      onClick={() => {
                        store.setSelectedWorkItemId(item.id)
                        bridge.selectPanel(null)
                        bridge.openRightbar(true, false)
                      }}
                    >
                      <div className={css.workItemTop}>
                        <span className={css.workItemIdent}>{item.ident}</span>
                        <Tag tone={categoryTone(item.category)}>{item.typeLabel}</Tag>
                      </div>
                      <span className={css.workItemTitle}>{item.title}</span>
                    </button>
                    <div className={css.workItemFoot}>
                      <span>{item.assigneeName ? `${item.stateName} · ${item.assigneeName}` : item.stateName}</span>
                      <button
                        type="button"
                        className={css.handoffLink}
                        onClick={() => {
                          store.setSelectedWorkItemId(item.id)
                          void store.launchWorkItemSession(item)
                        }}
                      >
                        {t('launchSessionAction')}
                      </button>
                    </div>
                  </li>
                )
              })
            )}
            {isLoadingIssues ? (
              <li className={css.mutedText} style={{ padding: '12px 8px', textAlign: 'center' }} role="status">
                {snap.busyAction === 'issues-search' ? t('searchingWorkItems') : t('loadingMoreWorkItems')}
              </li>
            ) : null}
          </ul>
        </>
      )}
    </section>
  )
}
