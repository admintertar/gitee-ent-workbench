/** Work-item list for one of the three category panels. */
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Button, IconChevronDownOutlineRegular, IconCloseOutlineRegular, Input, Menu, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ConversationViewsProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { NS } from './locales.ts'
import type { WorkItemCategory, WorkItemDetailSection } from './types.ts'
import type { WorkbenchSlotInjected } from './WorkbenchSlotInjected.ts'
import { useWorkbenchSnapshot, type WorkbenchStore } from './workbenchStore.ts'
import { WORK_ITEM_SESSION_SCOPE_SLOTS } from './WorkItemSessionScope.tsx'
import { WorkItemDescription } from './WorkItemDescription.tsx'
import { cx } from './cx.ts'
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

/** A native send may still be waiting for the Host when the panel closes. */
const COMPOSER_ADMISSION_TIMEOUT_MS = 10_000

function finalizeComposer(
  reference: SessionReference,
  onSent: () => Promise<void>,
  isBindingSucceeded: () => boolean,
  subscribeRetry: (listener: () => void) => () => void,
  draft: AbortController,
): Promise<void> {
  const { ctx, session } = reference.binding
  const input = ctx.get('conversation')?.input.for(ctx).state
  const isSubmitting = () => {
    const phase = input?.getSnapshot().phase
    return phase === 'sending' || phase === 'submitting' || phase === 'adjudicating'
  }
  return new Promise(resolve => {
    let finished = false
    let bindingAttempt: Promise<void> | undefined
    let bindingFailed = false
    let stopSession = () => {}
    let stopInput = () => {}
    let stopDraft = () => {}
    let stopRetry = () => {}
    const finish = () => {
      if (finished) return
      finished = true
      stopSession()
      stopInput()
      stopDraft()
      stopRetry()
      reference.release()
      resolve()
    }
    const settle = () => {
      if (session.getSnapshot().promptAttempted) {
        if (isBindingSucceeded()) {
          if (!isSubmitting()) finish()
          return
        }
        if (bindingFailed || bindingAttempt !== undefined) return
        bindingAttempt = Promise.resolve().then(onSent).then(() => {
          if (isBindingSucceeded()) {
            if (!isSubmitting()) finish()
          } else {
            bindingFailed = true
          }
        }, () => {
          bindingFailed = true
        }).finally(() => { bindingAttempt = undefined })
      } else if (!isSubmitting()) {
        draft.abort()
        finish()
      }
    }
    stopSession = session.subscribe(settle)
    if (input !== undefined) stopInput = input.subscribe(settle)
    stopRetry = subscribeRetry(() => {
      bindingFailed = false
      bindingAttempt = undefined
      settle()
    })
    const onDraftAbort = () => {
      if (session.getSnapshot().promptAttempted) {
        settle()
        return
      }
      if (!isSubmitting()) finish()
    }
    draft.signal.addEventListener('abort', onDraftAbort, { once: true })
    stopDraft = () => draft.signal.removeEventListener('abort', onDraftAbort)
    settle()
  })
}

function composerAdmissionGate(finalizer: Promise<void>, onLateSettle: () => void): Promise<boolean> {
  return new Promise(resolve => {
    let timedOut = false
    const timeout = window.setTimeout(() => {
      timedOut = true
      resolve(false)
    }, COMPOSER_ADMISSION_TIMEOUT_MS)
    void finalizer.then(() => {
      window.clearTimeout(timeout)
      if (timedOut) {
        onLateSettle()
        return
      }
      resolve(true)
    })
  })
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

function renderDetailSection(
  section: WorkItemDetailSection,
  value: unknown,
  emptyLabel: string,
  snapshot: ReturnType<WorkbenchStore['getSnapshot']>,
  onRetry: () => void,
  t: WorkItemsPageProps['t'],
) {
  const detail = snapshot.workItemDetail
  const error = detail?.sectionErrors[section]
  if (detail?.loadingSections.includes(section)) {
    return <div className={css.detailEmpty}>{t('workItemDetailLoading')}</div>
  }
  if (error !== undefined) {
    return <div className={css.detailSectionError} role="alert">
      <span>{error.message}</span>
      <Button variant="outline" onClick={onRetry}>{t('recoveryRetry')}</Button>
    </div>
  }
  return <DetailRecords value={value} emptyLabel={emptyLabel} />
}

const titleKey = {
  requirement: 'filterRequirement',
  task: 'filterTask',
  bug: 'filterBug',
} as const

const DETAIL_SPLITTER_HEIGHT = 12
const DETAIL_SECTION_MIN_HEIGHT = 112
const DETAIL_SPLITTER_KEY_STEP = 3
const DETAIL_PANEL_MIN_WIDTH = 420
const DETAIL_PANEL_MAX_WIDTH = 820
const DETAIL_PANEL_KEY_STEP = 32

function detailPanelMaxWidth(): number {
  return Math.min(DETAIL_PANEL_MAX_WIDTH, window.innerWidth * 0.4)
}

function detailSummaryShareBounds(splitHeight: number): { readonly min: number; readonly max: number } {
  const availableHeight = Math.max(1, splitHeight - DETAIL_SPLITTER_HEIGHT)
  const minimumShare = Math.min(50, DETAIL_SECTION_MIN_HEIGHT / availableHeight * 100)
  const maximumShare = Math.max(50, (1 - DETAIL_SECTION_MIN_HEIGHT / availableHeight) * 100)
  return { min: minimumShare, max: maximumShare }
}

function clampDetailSummaryShare(share: number, bounds: { readonly min: number; readonly max: number }): number {
  return Math.min(bounds.max, Math.max(bounds.min, share))
}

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
  const detailSplitRef = useRef<HTMLDivElement>(null)
  const detailPanelRef = useRef<HTMLElement>(null)
  const detailSplitterDrag = useRef<{ readonly pointerId: number; readonly startY: number; readonly startShare: number; readonly splitHeight: number } | undefined>(undefined)
  const detailPanelDrag = useRef<{ readonly pointerId: number; readonly startX: number; readonly startWidth: number } | undefined>(undefined)
  const scrollbarHideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [detailPointerActive, setDetailPointerActive] = useState(false)
  const [detailSummaryShare, setDetailSummaryShare] = useState(50)
  const [detailSplitHeight, setDetailSplitHeight] = useState(0)
  const [detailSplitterDragging, setDetailSplitterDragging] = useState(false)
  const [detailPanelWidth, setDetailPanelWidth] = useState<number>()
  const [detailPanelResizing, setDetailPanelResizing] = useState(false)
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
  const detailShareBounds = detailSummaryShareBounds(detailSplitHeight)

  useEffect(() => {
    if (detailTab !== 'details' || snap.selectedWorkItemId === undefined) return
    const split = detailSplitRef.current
    if (split === null) return
    const updateHeight = () => { setDetailSplitHeight(split.clientHeight) }
    updateHeight()
    const observer = new ResizeObserver(updateHeight)
    observer.observe(split)
    return () => { observer.disconnect() }
  }, [detailTab, snap.selectedWorkItemId, snap.workItemDetailLoading])

  useEffect(() => {
    setDetailSummaryShare(current => clampDetailSummaryShare(current, detailShareBounds))
  }, [detailShareBounds.max, detailShareBounds.min])

  const revealDetailScrollbars = () => {
    setDetailPointerActive(true)
    if (scrollbarHideTimer.current !== undefined) window.clearTimeout(scrollbarHideTimer.current)
    scrollbarHideTimer.current = window.setTimeout(() => {
      setDetailPointerActive(false)
      scrollbarHideTimer.current = undefined
    }, 300)
  }

  const onDetailSplitterPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    const splitHeight = detailSplitRef.current?.clientHeight ?? detailSplitHeight
    detailSplitterDrag.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startShare: detailSummaryShare,
      splitHeight,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDetailSplitterDragging(true)
    revealDetailScrollbars()
  }

  const onDetailSplitterPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = detailSplitterDrag.current
    if (drag === undefined || drag.pointerId !== event.pointerId) return
    const availableHeight = Math.max(1, drag.splitHeight - DETAIL_SPLITTER_HEIGHT)
    const nextShare = drag.startShare + (event.clientY - drag.startY) / availableHeight * 100
    setDetailSummaryShare(clampDetailSummaryShare(nextShare, detailSummaryShareBounds(drag.splitHeight)))
    revealDetailScrollbars()
  }

  const stopDetailSplitterDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (detailSplitterDrag.current?.pointerId !== event.pointerId) return
    detailSplitterDrag.current = undefined
    setDetailSplitterDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  const onDetailSplitterKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const bounds = detailSummaryShareBounds(detailSplitRef.current?.clientHeight ?? detailSplitHeight)
    const changes: Readonly<Record<string, number>> = {
      ArrowUp: -DETAIL_SPLITTER_KEY_STEP, ArrowDown: DETAIL_SPLITTER_KEY_STEP,
      PageUp: -10, PageDown: 10, Home: bounds.min - detailSummaryShare, End: bounds.max - detailSummaryShare,
    }
    const change = changes[event.key]
    if (change === undefined) return
    event.preventDefault()
    setDetailSummaryShare(current => clampDetailSummaryShare(current + change, bounds))
    revealDetailScrollbars()
  }

  const onDetailPanelPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    detailPanelDrag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: detailPanelRef.current?.getBoundingClientRect().width ?? detailPanelMaxWidth(),
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDetailPanelResizing(true)
  }

  const onDetailPanelPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = detailPanelDrag.current
    if (drag === undefined || drag.pointerId !== event.pointerId) return
    const width = Math.max(DETAIL_PANEL_MIN_WIDTH, Math.min(detailPanelMaxWidth(), drag.startWidth + drag.startX - event.clientX))
    setDetailPanelWidth(width)
  }

  const stopDetailPanelResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (detailPanelDrag.current?.pointerId !== event.pointerId) return
    detailPanelDrag.current = undefined
    setDetailPanelResizing(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  const onDetailPanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const currentWidth = detailPanelWidth ?? detailPanelRef.current?.getBoundingClientRect().width ?? detailPanelMaxWidth()
    const change = event.key === 'ArrowLeft' ? DETAIL_PANEL_KEY_STEP
      : event.key === 'ArrowRight' ? -DETAIL_PANEL_KEY_STEP
        : event.key === 'Home' ? DETAIL_PANEL_MIN_WIDTH - currentWidth
        : event.key === 'End' ? detailPanelMaxWidth() - currentWidth : undefined
    if (change === undefined) return
    event.preventDefault()
    setDetailPanelWidth(Math.max(DETAIL_PANEL_MIN_WIDTH, Math.min(detailPanelMaxWidth(), currentWidth + change)))
  }

  useEffect(() => () => {
    if (scrollbarHideTimer.current !== undefined) window.clearTimeout(scrollbarHideTimer.current)
  }, [])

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
            aria-label={t('workItemResizeDetailPanel')} aria-valuemin={DETAIL_PANEL_MIN_WIDTH}
            aria-valuemax={Math.round(detailPanelMaxWidth())} aria-valuenow={Math.round(detailPanelWidth ?? detailPanelRef.current?.getBoundingClientRect().width ?? detailPanelMaxWidth())}
            onPointerDown={onDetailPanelPointerDown} onPointerMove={onDetailPanelPointerMove}
            onPointerUp={stopDetailPanelResize} onPointerCancel={stopDetailPanelResize}
            onLostPointerCapture={() => { detailPanelDrag.current = undefined; setDetailPanelResizing(false) }}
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
                  style={{ '--detail-summary-size': `${Math.max(0, (detailSplitHeight - DETAIL_SPLITTER_HEIGHT) * detailSummaryShare / 100)}px` } as CSSProperties}>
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
                  onLostPointerCapture={() => { detailSplitterDrag.current = undefined; setDetailSplitterDragging(false) }}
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

function DetailField({ label, value }: { readonly label: string; readonly value: string | undefined }) {
  return <div className={css.detailField}><dt>{label}</dt><dd>{value || '—'}</dd></div>
}

function countItems(value: unknown, fallback?: unknown): number {
  const records = recordArray(value)
  if (records.length > 0) return records.length
  return typeof fallback === 'number' && Number.isSafeInteger(fallback) && fallback >= 0 ? fallback : 0
}

function recordArray(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
  if (typeof value === 'object' && value !== null && 'data' in value) return recordArray((value as { data: unknown }).data)
  return []
}

function detailString(value: Record<string, unknown> | undefined, ...keys: string[]): string | undefined {
  let current: unknown = value
  for (const key of keys) {
    if (typeof current !== 'object' || current === null || !(key in current)) return undefined
    current = (current as Record<string, unknown>)[key]
  }
  return typeof current === 'string' && current.length > 0 ? current : undefined
}

function detailStrings(value: unknown, objectKeys: readonly string[] = ['name', 'title']): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(item => {
    if (typeof item === 'string') return [item]
    if (typeof item !== 'object' || item === null) return []
    const record = item as Record<string, unknown>
    for (const key of objectKeys) if (typeof record[key] === 'string') return [record[key] as string]
    return []
  })
}

function DetailRecords({ value, emptyLabel }: { readonly value: unknown; readonly emptyLabel: string }) {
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

function safeDetailUrl(value: string | undefined): string | undefined {
  if (!value) return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : undefined
  } catch {
    return undefined
  }
}

function formatDate(value: string | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

function formatDateRange(start: string | undefined, end: string | undefined): string {
  if (!start && !end) return '—'
  if (!start) return formatDate(end)
  if (!end) return formatDate(start)
  return `${formatDate(start)} – ${formatDate(end)}`
}

function relativeSessionTime(timestamp: number, t: PropsLocale<typeof NS>['t']): string {
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000))
  if (elapsedMinutes < 1) return t('sessionTimeJustNow')
  if (elapsedMinutes < 60) return t('sessionTimeMinutes', { n: elapsedMinutes })
  const elapsedHours = Math.floor(elapsedMinutes / 60)
  if (elapsedHours < 24) return t('sessionTimeHours', { n: elapsedHours })
  return t('sessionTimeDays', { n: Math.floor(elapsedHours / 24) })
}
