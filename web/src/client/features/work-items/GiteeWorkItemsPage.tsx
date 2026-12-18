/** Work-item list for one of the three category panels. */
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Button, IconChevronDownOutlineRegular, IconCloseOutlineRegular, Input, Menu, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ConversationViewsProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { NS } from '../../locales.ts'
import type { WorkItemCategory } from '../../types.ts'
import type { WorkbenchSlotInjected } from '../../WorkbenchSlotInjected.ts'
import { useWorkbenchSnapshot, type WorkbenchStore } from '../../workbenchStore.ts'
import { countItems, DetailField, DetailRecords, detailString, detailStrings, formatDate, formatDateRange, relativeSessionTime } from './presentation.tsx'
import { composerAdmissionGate, finalizeComposer } from './composer.ts'
import { renderDetailSection } from './detail-section.tsx'
import type { WorkItemDetailSection } from '../../types.ts'
import { WORK_ITEM_SESSION_SCOPE_SLOTS } from './WorkItemSessionScope.tsx'
import { useWorkItemDetailPanel } from './useWorkItemDetailPanel.ts'
import { WorkItemDescription } from './WorkItemDescription.tsx'
import { cx } from '../../cx.ts'
import css from './GiteeWorkItemsPage.module.css'

interface WorkItemsInjected extends WorkbenchSlotInjected {
  readonly category: Exclude<WorkItemCategory, 'other'>
}

type WorkItemsPageProps = PropsRuntime<'main'> & PropsLocale<typeof NS> & PropsRenderFactories & InjectFace<WorkItemsInjected>
type RequirementPageProps = WorkItemsPageProps & PropsRenderSlots<typeof WORK_ITEM_SESSION_SCOPE_SLOTS.requirement>
type TaskPageProps = WorkItemsPageProps & PropsRenderSlots<typeof WORK_ITEM_SESSION_SCOPE_SLOTS.task>
type BugPageProps = WorkItemsPageProps & PropsRenderSlots<typeof WORK_ITEM_SESSION_SCOPE_SLOTS.bug>

interface FilterOption {
  readonly id: string
  readonly name: string
}

function EmptyConversationView(_props: ConversationViewsProps) {
  return null
}

function WorkItemFilter({ label, allLabel, value, options, onChange }: {
  readonly label: string
  readonly allLabel: string
  readonly value: string
  readonly options: readonly FilterOption[]
  readonly onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const selectedLabel = options.find(option => option.id === value)?.name ?? allLabel
  const selectedId = value || '__all__'

  return <div className={css.filter}>
    <span>{label}</span>
    <Menu open={open} portal compact selectedId={selectedId} onClose={() => { setOpen(false) }}
      onSelect={id => { onChange(id === '__all__' ? '' : id); setOpen(false) }}
      items={[{ id: '__all__', label: allLabel }, ...options.map(option => ({ id: option.id, label: option.name }))]}
      anchor={<Button variant="outline" className={css.filterButton} aria-label={`${label}: ${selectedLabel}`}
        aria-haspopup="menu" aria-expanded={open} onClick={() => { setOpen(current => !current) }}>
        <span className={css.filterValue}>{selectedLabel}</span>
        <IconChevronDownOutlineRegular size={14} />
      </Button>} />
  </div>
}

const titleKey = {
  requirement: 'filterRequirement',
  task: 'filterTask',
  bug: 'filterBug',
} as const

function useCategory(store: WorkbenchStore, category: WorkItemCategory) {
  const snap = useWorkbenchSnapshot(store)
  useEffect(() => {
    if (snap.categoryFilter !== category) store.setCategoryFilter(category)
  }, [category, snap.categoryFilter, store])
  return snap
}

function GiteeWorkItemsPage({ store, bridge, category, t, useSessions, useSessionStatus, useDocumentPortal, SessionProvider, renderSlot, renderFactorySlot }: WorkItemsPageProps & {
  readonly SessionProvider: import('@deepseek-ai/dsh-client-ui-slots/client').SessionProviderComponent
  readonly renderSlot: RequirementPageProps['renderSlot'] & TaskPageProps['renderSlot'] & BugPageProps['renderSlot']
}) {
  const Portal = useDocumentPortal()
  const snap = useCategory(store, category)
  const sessions = useSessions(list => list)
  const sessionStatuses = useSessionStatus(statuses => statuses)
  const listRef = useRef<HTMLDivElement>(null)
  const [detailTab, setDetailTab] = useState<'details' | 'children' | 'related' | 'tests' | 'reviews' | 'documents' | 'attachments'>('details')
  const [activityTab, setActivityTab] = useState<'sessions' | 'notes' | 'logs'>('sessions')
  const [composerSession, setComposerSession] = useState<{
    readonly workItemId: number | string
    readonly reference: SessionReference
    readonly onSent: () => void
  }>()
  const [failedBindings, setFailedBindings] = useState<ReadonlyArray<{
    readonly workItemId: number | string
    readonly sessionId: string
    readonly retry: () => void
  }>>([])
  const [composerError, setComposerError] = useState<string>()
  const [bindingPending, setBindingPending] = useState(false)
  const [composerGeneration, setComposerGeneration] = useState(0)
  const composerAdmission = useRef<Promise<boolean>>(Promise.resolve(true))
  const detailPanel = useWorkItemDetailPanel({
    detailTab,
    selectedWorkItemId: snap.selectedWorkItemId,
    workItemDetailLoading: snap.workItemDetailLoading,
  })
  const { detailSplitRef, detailPanelRef, detailPointerActive, detailSummaryShare, detailSplitHeight,
    detailSplitterDragging, detailPanelWidth, detailPanelResizing, detailShareBounds,
    panelMinWidth, panelMaxWidth, splitterHeight, revealDetailScrollbars,
    onDetailSplitterPointerDown, onDetailSplitterPointerMove, stopDetailSplitterDrag,
    onDetailSplitterLostPointerCapture, onDetailSplitterKeyDown,
    onDetailPanelPointerDown, onDetailPanelPointerMove, stopDetailPanelResize,
    onDetailPanelLostPointerCapture, onDetailPanelKeyDown } = detailPanel
  const issues = snap.issuePage?.issues ?? []
  const selectedItem = issues.find(item => String(item.id) === String(snap.selectedWorkItemId))
  const workItemId = selectedItem?.id
  const detailed = snap.workItemDetail?.workItemId !== undefined
    && String(snap.workItemDetail.workItemId) === String(snap.selectedWorkItemId)
    ? snap.workItemDetail.detail
    : undefined
  const isLoading = snap.busyAction === 'issues-page' || snap.busyAction === 'issues-search'
  const total = snap.issueQuery.trim()
    ? snap.issuePage?.totalCount ?? issues.length
    : snap.projectData?.overview?.categoryCounts?.[category] ?? snap.issuePage?.totalCount ?? issues.length
  const linkedSessionIds = snap.workItemSessions[String(selectedItem?.id ?? '')] ?? []
  const linkedSessions = linkedSessionIds.flatMap(sessionId => {
    const session = sessions.byId[sessionId]
    return session === undefined ? [] : [{ session, status: sessionStatuses.get(sessionId) }]
  })

  useEffect(() => {
    setComposerSession(undefined)
    setComposerError(undefined)
    if (workItemId === undefined) return
    const draft = new AbortController()
    let alive = true
    let release = () => draft.abort()
    const showError = (error: unknown) => {
      setComposerError(error instanceof Error ? error.message : t('workItemSessionStartFailed'))
    }
    const create = async () => {
      const previousComposerSettled = await composerAdmission.current
      draft.signal.throwIfAborted()
      return store.createWorkItemComposerSession(workItemId, draft.signal, !previousComposerSettled)
    }
    void create().then(id => {
      if (!alive) return
      const reference = bridge.retainSession?.(id)
      if (reference === undefined) throw new Error('当前 DSH 无法保留新会话。')
      let bindAttempt: Promise<void> | undefined
      let bindingSucceeded = false
      const retryListeners = new Set<() => void>()
      let retryBinding = () => {}
      const onSent = (): Promise<void> => {
        if (bindingSucceeded) return Promise.resolve()
        if (bindAttempt !== undefined) return bindAttempt
        setComposerError(undefined)
        setBindingPending(true)
        bindAttempt = store.bindWorkItemSession(workItemId, id).then(() => {
          bindingSucceeded = true
          setFailedBindings(previous => previous.filter(binding => binding.sessionId !== id))
          bridge.openSession(id)
          bridge.selectPanel(null)
          if (alive) {
            setComposerSession(undefined)
          }
        }).catch(error => {
          showError(error)
          setFailedBindings(previous => [
            ...previous.filter(binding => binding.sessionId !== id),
            { workItemId, sessionId: id, retry: retryBinding },
          ])
          bindAttempt = undefined
        }).finally(() => {
          setBindingPending(false)
        })
        return bindAttempt
      }
      retryBinding = (): void => {
        for (const listener of [...retryListeners]) listener()
        void onSent()
      }
      release = () => {
        const finalizer = finalizeComposer(reference, onSent, () => bindingSucceeded, listener => {
          retryListeners.add(listener)
          return () => { retryListeners.delete(listener) }
        }, draft)
        let admission: Promise<boolean>
        admission = composerAdmissionGate(finalizer, () => {
          if (composerAdmission.current === admission) {
            composerAdmission.current = Promise.resolve(true)
          }
        })
        composerAdmission.current = admission
      }
      setComposerSession({ workItemId, reference, onSent: retryBinding })
    }).catch((error: unknown) => {
      draft.abort()
      showError(error)
    })
    return () => {
      alive = false
      release()
    }
  }, [bridge, composerGeneration, workItemId, store, t])

  const activeDetailSection: WorkItemDetailSection | undefined = detailTab === 'related' ? 'related'
    : detailTab === 'reviews' ? 'reviews'
      : detailTab === 'attachments' ? 'attachments'
        : detailTab === 'details' && activityTab === 'notes' ? 'notes'
          : detailTab === 'details' && activityTab === 'logs' ? 'logs' : undefined

  useEffect(() => {
    if (activeDetailSection !== undefined && snap.selectedWorkItemId !== undefined) {
      void store.loadWorkItemDetailSection(activeDetailSection)
    }
  }, [activeDetailSection, snap.selectedWorkItemId, store])

  const renderSection = (section: WorkItemDetailSection, value: unknown, emptyLabel: string) =>
    renderDetailSection(section, value, emptyLabel, snap,
      () => { void store.loadWorkItemDetailSection(section, true) }, t)
  const isDetailSectionLoading = (section: WorkItemDetailSection) => snap.workItemDetail?.loadingSections.includes(section) === true

  useEffect(() => {
    void store.loadWorkItemFilterData()
    if (snap.phase !== 'workbench' || snap.categoryFilter !== category) return
    const query = snap.issueQuery.trim()
    if (snap.issuePage !== undefined && snap.issuePageCache.some(entry => entry.category === category
      && entry.search === `${query}\u0000${snap.assigneeFilter}\u0000${snap.stateFilter}` && entry.page === 1)) return
    if (snap.busyAction === 'issues-page' || snap.busyAction === 'issues-search') return
    const timer = window.setTimeout(() => { void store.searchIssues(query) }, query ? 300 : 0)
    return () => window.clearTimeout(timer)
  }, [category, snap.assigneeFilter, snap.busyAction, snap.categoryFilter, snap.issuePage, snap.issuePageCache, snap.issueQuery, snap.phase, snap.stateFilter, store])

  useEffect(() => {
    const onScroll = (event: Event) => {
      const list = event.currentTarget as HTMLDivElement
      if (list.scrollHeight - list.scrollTop - list.clientHeight < 120
        && snap.issuePage?.hasMore && !isLoading) void store.loadMoreIssues()
    }
    const list = listRef.current
    if (!list) return
    list.addEventListener('scroll', onScroll)
    return () => list.removeEventListener('scroll', onScroll)
  }, [isLoading, snap.issuePage?.hasMore, store])

  return (
    <main className={cx(css.page, selectedItem !== undefined && css.pageWithDetails)}
      style={detailPanelWidth === undefined ? undefined : { '--work-item-detail-width': detailPanelWidth + 'px' } as CSSProperties}>
      <header className={css.header} data-window-drag>
        <div><h1>{t(titleKey[category])}</h1><p>{snap.activeProject?.program.name}</p></div>
        <span>{`${issues.length} / ${total}`}</span>
      </header>
      <div className={css.search}>
        <Input className={css.searchInput ?? ''} value={snap.issueQuery} onChange={event => { store.setIssueQuery(event.target.value) }} placeholder={t('searchWorkItems')} aria-label={t('searchWorkItems')} />
        <WorkItemFilter label={t('assigneeFilter')} allLabel={t('filterAllAssignees')} value={snap.assigneeFilter}
          options={snap.workItemFilters.assignees} onChange={value => { store.setAssigneeFilter(value) }} />
        <WorkItemFilter label={t('stateFilter')} allLabel={t('filterAllStates')} value={snap.stateFilter}
          options={snap.workItemFilters.statesByCategory[category]} onChange={value => { store.setStateFilter(value) }} />
      </div>
      {snap.workItemFilterLoading ? <p className={css.filterDataStatus}>{t('workItemFilterDataLoading')}</p> : null}
      {snap.workItemFilterError ? <p className={css.filterDataError} role="alert">
        <span>{snap.workItemFilterError.message}</span>
        <Button variant="ghost" onClick={() => { void store.retryWorkItemFilterData() }}>{t('recoveryRetry')}</Button>
      </p> : null}
      {snap.phase !== 'workbench' ? <p>{t('workItemsEmpty')}</p> : null}
      <div ref={listRef} className={css.listScroll}>
        <ul className={css.list} data-work-items-list="">
        {issues.length === 0 ? <li className={css.empty}>{isLoading ? t('searchingWorkItems') : t('workItemsEmpty')}</li> : issues.map(item => (
          <li key={item.id}>
            <button type="button" className={`${css.item} ${String(item.id) === String(snap.selectedWorkItemId) ? css.itemSelected : ''}`} onClick={() => {
              setComposerError(undefined)
              store.setSelectedWorkItemId(item.id)
              setDetailTab('details')
              setActivityTab('sessions')
            }}>
              <span className={css.itemMain}>
                <span className={css.identity}>
                  <span className={css.ident}>{item.ident}</span>
                  <span className={css.title}>{item.title}</span>
                </span>
                <span className={css.primaryMeta}>
                  <span>{item.priorityLabel ?? '—'}</span>
                  <span className={css.state}>{item.stateName}</span>
                </span>
              </span>
              <span className={css.itemDetails}>
                <span className={css.labels}>{item.labels.length ? item.labels.join('、') : t('noWorkItemLabels')}</span>
                <span>{`${t('workItemCreatedAt')} ${formatDate(item.createdAt)}`}</span>
                <span>{`${t('workItemAssignee')} ${item.assigneeName ?? '—'}`}</span>
                <span>{item.planStartedAt || item.deadline
                  ? `${item.planStartedAt ? `${t('planStartPrefix')} ${formatDate(item.planStartedAt)}` : ''}${item.deadline ? `${item.planStartedAt ? ' · ' : ''}${t('planDeadlinePrefix')} ${formatDate(item.deadline)}` : ''}`
                  : `${t('workItemPlan')} —`}</span>
              </span>
            </button>
          </li>
        ))}
        {isLoading && issues.length > 0 ? <li className={css.loading}>{t('loadingMoreWorkItems')}</li> : null}
        {snap.error ? <li className={css.error}>{snap.error.message}</li> : null}
        </ul>
      </div>
      {selectedItem ? <Portal><>
        <button type="button" className={css.detailBackdrop} aria-label={t('workItemCloseDetails')}
          onClick={() => { store.setSelectedWorkItemId(undefined) }} />
        <aside ref={detailPanelRef} className={cx(css.detailPanel, css.detailPanelDocked, detailPanelResizing && css.detailPanelResizing, detailPointerActive && css.detailScrollbarsVisible)}
          style={detailPanelWidth === undefined ? undefined : { '--work-item-detail-width': detailPanelWidth + 'px' } as CSSProperties}
          aria-label={t('workItemDetails')} onWheel={revealDetailScrollbars} onScrollCapture={revealDetailScrollbars}>
          <div className={css.detailPanelResizeHandle} role="separator" tabIndex={0} aria-orientation="vertical"
            aria-label={t('workItemResizeDetailPanel')} aria-valuemin={panelMinWidth}
            aria-valuemax={Math.round(panelMaxWidth())} aria-valuenow={Math.round(detailPanelWidth ?? detailPanelRef.current?.getBoundingClientRect().width ?? panelMaxWidth())}
            onPointerDown={onDetailPanelPointerDown} onPointerMove={onDetailPanelPointerMove}
            onPointerUp={stopDetailPanelResize} onPointerCancel={stopDetailPanelResize}
            onLostPointerCapture={onDetailPanelLostPointerCapture}
            onKeyDown={onDetailPanelKeyDown} />
          <header className={css.detailHeader}>
            <div className={css.detailHeading}>
              <h2>{detailString(detailed, 'title') ?? selectedItem.title}</h2>
              <p>{detailString(detailed, 'author', 'name', 'login') ?? selectedItem.authorName ?? ''}{t('workItemCreatedAt')} {formatDate(detailString(detailed, 'created_at') ?? selectedItem.createdAt)}{(detailString(detailed, 'updated_at') ?? selectedItem.updatedAt) ? ` · ${t('workItemUpdatedAt')} ${formatDate(detailString(detailed, 'updated_at') ?? selectedItem.updatedAt)}` : ''}</p>
            </div>
            <Button variant="ghost" className={css.closeDetails} aria-label={t('workItemCloseDetails')}
              onClick={() => { store.setSelectedWorkItemId(undefined) }}>
              <IconCloseOutlineRegular size={16} />
            </Button>
          </header>
          <nav className={css.detailTabs} aria-label={t('workItemDetailSections')}>
            {(['details', 'children', 'related', 'tests', 'reviews', 'documents', 'attachments'] as const).map(tab => (
              <button key={tab} type="button" className={detailTab === tab ? css.detailTabActive : css.detailTab}
                aria-current={detailTab === tab ? 'page' : undefined} onClick={() => { setDetailTab(tab) }}>
                {t(`workItemTab${tab[0]?.toUpperCase()}${tab.slice(1)}` as 'workItemTabDetails')}
                {tab === 'children' && countItems(detailed?.children, detailed?.children_count) > 0 ? <span>{countItems(detailed?.children, detailed?.children_count)}</span> : null}
              </button>
            ))}
          </nav>
          {snap.workItemDetailLoading ? <div className={css.detailEmpty}>{t('workItemDetailLoading')}</div>
            : snap.workItemDetailError ? <div className={css.detailEmpty} role="alert">{snap.workItemDetailError.message}</div>
              : detailTab === 'details' ? <div className={css.detailContent}>
                <div ref={detailSplitRef} className={cx(css.detailSplit, detailSplitterDragging && css.detailSplitDragging)}
                  style={{ '--detail-summary-size': `${Math.max(0, (detailSplitHeight - splitterHeight) * detailSummaryShare / 100)}px` } as CSSProperties}>
                <div className={css.detailSummary} onPointerEnter={revealDetailScrollbars} onPointerMove={revealDetailScrollbars}>
                  <dl className={css.detailGrid}>
                    <DetailField label={t('workItemAssignee')} value={detailString(detailed, 'assignee', 'name', 'login') ?? selectedItem.assigneeName} />
                    <DetailField label={t('workItemType')} value={detailString(detailed, 'issue_type', 'title') ?? selectedItem.typeLabel} />
                    <DetailField label={t('workItemPlan')} value={formatDateRange(
                      detailString(detailed, 'plan_started_at') ?? selectedItem.planStartedAt,
                      detailString(detailed, 'deadline') ?? selectedItem.deadline,
                    )} />
                    <DetailField label={t('workItemProject')} value={detailString(detailed, 'program', 'name') ?? snap.activeProject?.program.name} />
                    <DetailField label={t('workItemPriority')} value={detailString(detailed, 'priority_human', 'title') ?? selectedItem.priorityLabel} />
                    <DetailField label={t('workItemState')} value={detailString(detailed, 'issue_state', 'title') ?? selectedItem.stateName} />
                    <DetailField label={t('workItemLabels')} value={detailStrings(detailed?.labels).join('、') || selectedItem.labels.join('、')} />
                    <DetailField label={t('workItemCollaborators')} value={detailStrings(detailed?.collaborators, ['name', 'login']).join('、')} />
                  </dl>
                  <div className={css.descriptionContent}>
                    <WorkItemDescription imageLabel={t('workItemImages')}
                      descriptionLabel={t('workItemDescription')}
                      emptyLabel={t('workItemNoDescription')} closeLabel={t('workItemImagePreviewClose')}
                      previousLabel={t('workItemImagePrevious')} nextLabel={t('workItemImageNext')}
                      zoomOutLabel={t('workItemImageZoomOut')} zoomInLabel={t('workItemImageZoomIn')}
                      rotateLabel={t('workItemImageRotate')} resetLabel={t('workItemImageReset')}
                      value={detailString(detailed, 'description')?.trim() || detailString(detailed, 'body')?.trim() || selectedItem.description.trim()} />
                  </div>
                </div>
                <div className={css.detailSplitter} role="separator" tabIndex={0} aria-orientation="horizontal"
                  aria-label={t('workItemResizeDetailSections')} aria-valuemin={Math.round(detailShareBounds.min)}
                  aria-valuemax={Math.round(detailShareBounds.max)} aria-valuenow={Math.round(detailSummaryShare)}
                  onPointerDown={onDetailSplitterPointerDown} onPointerMove={onDetailSplitterPointerMove}
                  onPointerUp={stopDetailSplitterDrag} onPointerCancel={stopDetailSplitterDrag}
                  onLostPointerCapture={onDetailSplitterLostPointerCapture}
                  onKeyDown={onDetailSplitterKeyDown} onPointerEnter={revealDetailScrollbars} />
                <section className={css.activitySection}>
                  <nav className={css.activityTabs} aria-label={t('workItemActivitySections')}>
                    <button type="button" className={activityTab === 'sessions' ? css.activityTabActive : css.activityTab}
                      onClick={() => { setActivityTab('sessions') }}>{t('workItemLinkedSessions')}<span>{linkedSessions.length}</span></button>
                    <button type="button" className={activityTab === 'notes' ? css.activityTabActive : css.activityTab}
                      onClick={() => { setActivityTab('notes') }}>{t('workItemComments')}<span>{countItems(snap.workItemDetail?.notes)}</span></button>
                    <button type="button" className={activityTab === 'logs' ? css.activityTabActive : css.activityTab}
                      onClick={() => { setActivityTab('logs') }}>{t('workItemOperationLogs')}<span>{countItems(snap.workItemDetail?.operationLogs)}</span></button>
                  </nav>
                  {activityTab === 'sessions' ? <>
                    <div className={css.linkedSessionList}>
                      {linkedSessions.map(({ session, status }) => <button key={session.id} type="button" className={css.linkedSessionCard}
                        title={session.id}
                        onClick={() => { bridge.selectPanel(null); bridge.openSession(session.id) }}>
                        <span className={css.linkedSessionHeader}>
                          <strong>{session.displayTitle ?? session.title ?? session.id}</strong>
                          <span className={css.linkedSessionStatus} aria-label={t('sessionStatus')}>
                            <StateDot state={status?.pendingInteraction ? 'warning'
                              : status?.running === true || session.running ? 'ongoing'
                                : status?.completionFailed ? 'error'
                                  : status?.completionUnread ? 'done' : 'idle'} />
                            <span>{status?.pendingInteraction ? t('sessionNeedsAttention')
                              : status?.running === true || session.running ? t('sessionInProgress')
                                : status?.completionFailed ? t('sessionFailed')
                                  : status?.completionUnread ? t('sessionCompleted') : t('sessionIdle')}</span>
                          </span>
                        </span>
                        {session.updatedAt > 0 ? <span className={css.linkedSessionMeta}>
                          {t('sessionLastActive', { time: relativeSessionTime(session.updatedAt, t) })}
                        </span> : null}
                      </button>)}
                    </div>
                  </>
                    : isDetailSectionLoading(activityTab === 'notes' ? 'notes' : 'logs')
                      ? <div className={css.activityEmpty}>{t('workItemDetailLoading')}</div>
                      : renderSection(activityTab === 'notes' ? 'notes' : 'logs',
                      activityTab === 'notes' ? snap.workItemDetail?.notes : snap.workItemDetail?.operationLogs,
                      activityTab === 'notes' ? t('workItemNoComments') : t('workItemNoOperationLogs'))}
                </section>
                </div>
              </div> : detailTab === 'children' ? <DetailRecords value={detailed?.children} emptyLabel={t('workItemNoChildren')} />
                : detailTab === 'related' ? renderSection('related', snap.workItemDetail?.relatedIssues, t('workItemNoRelatedItems'))
                  : detailTab === 'reviews' ? renderSection('reviews', snap.workItemDetail?.pullRequests, t('workItemNoPullRequests'))
                    : detailTab === 'attachments' ? renderSection('attachments', snap.workItemDetail?.attachments, t('workItemNoAttachments'))
                      : detailTab === 'documents' ? <DetailRecords value={detailed?.documents} emptyLabel={t('workItemNoDocuments')} />
                        : detailTab === 'tests' ? <div className={css.detailEmpty}>{t('workItemTestsUnavailable')}</div>
                        : <DetailRecords value={snap.workItemDetail?.operationLogs} emptyLabel={t('workItemNoActivity')} />}
          <div className={css.detailComposer}>
            {composerError ? <p className={css.composerError} role="alert">{composerError}</p> : null}
            {failedBindings.map(binding => <Button key={binding.sessionId} variant="outline"
              disabled={bindingPending} onClick={binding.retry}>
              {t('workItemSessionRetryBindingForItem', { workItemId: binding.workItemId })}
            </Button>)}
            {composerError && composerSession?.workItemId === selectedItem.id && !failedBindings.some(binding => binding.sessionId === composerSession.reference.sessionId) ? <Button variant="outline"
              disabled={bindingPending} onClick={() => { void composerSession.onSent() }}>
              {t('workItemSessionRetryBinding')}
            </Button> : null}
            {composerError && composerSession?.workItemId !== selectedItem.id ? <Button variant="outline"
              className={css.startComposer} onClick={() => { setComposerError(undefined); setComposerGeneration(value => value + 1) }}>
              {t('recoveryRetry')}
            </Button> : null}
            {composerSession === undefined && composerError === undefined
              ? <p className={css.composerLoading}>{t('workItemSessionStarting')}</p> : null}
            {composerSession?.workItemId === selectedItem.id ? <SessionProvider session={composerSession.reference}>
              {category === 'requirement' ? renderSlot(WORK_ITEM_SESSION_SCOPE_SLOTS.requirement, { onSent: composerSession.onSent })
                : category === 'task' ? renderSlot(WORK_ITEM_SESSION_SCOPE_SLOTS.task, { onSent: composerSession.onSent })
                  : renderSlot(WORK_ITEM_SESSION_SCOPE_SLOTS.bug, { onSent: composerSession.onSent })}
              {renderFactorySlot('conversation.content', {
                variant: 'embedded', phase: 'active', hero: false,
                onWorkspaceSelected: async () => {},
              }, { slots: { views: EmptyConversationView } })}
            </SessionProvider> : null}
          </div>
        </aside>
      </></Portal> : null}
    </main>
  )
}

export function GiteeRequirementsPage(props: RequirementPageProps) {
  return <GiteeWorkItemsPage {...props} category="requirement" />
}

export function GiteeTasksPage(props: TaskPageProps) {
  return <GiteeWorkItemsPage {...props} category="task" />
}

export function GiteeBugsPage(props: BugPageProps) {
  return <GiteeWorkItemsPage {...props} category="bug" />
}
