/** Pointer and keyboard resizing for the work-item detail panel. */
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'

const DETAIL_SPLITTER_HEIGHT = 12
const DETAIL_SECTION_MIN_HEIGHT = 112
const DETAIL_SPLITTER_KEY_STEP = 3
const DETAIL_PANEL_MIN_WIDTH = 420
const DETAIL_PANEL_MAX_WIDTH = 820
const DETAIL_PANEL_KEY_STEP = 32

/** Keep the detail overlay within the available viewport while preserving a usable split. */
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

/** Own the pointer and keyboard resizing behavior for the work-item detail overlay. */
export function useWorkItemDetailPanel({
  detailTab,
  selectedWorkItemId,
  workItemDetailLoading,
}: {
  readonly detailTab: string
  readonly selectedWorkItemId: string | number | undefined
  readonly workItemDetailLoading: boolean
}) {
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

  /** Keep pointer scrolling visible briefly after activity inside the overlay. */
  const revealDetailScrollbars = () => {
    setDetailPointerActive(true)
    if (scrollbarHideTimer.current !== undefined) window.clearTimeout(scrollbarHideTimer.current)
    scrollbarHideTimer.current = window.setTimeout(() => {
      setDetailPointerActive(false)
      scrollbarHideTimer.current = undefined
    }, 300)
  }

  useEffect(() => {
    if (detailTab !== 'details' || selectedWorkItemId === undefined) return
    const split = detailSplitRef.current
    if (split === null) return
    const updateHeight = () => { setDetailSplitHeight(split.clientHeight) }
    updateHeight()
    const observer = new ResizeObserver(updateHeight)
    observer.observe(split)
    return () => { observer.disconnect() }
  }, [detailTab, selectedWorkItemId, workItemDetailLoading])

  const detailShareBounds = detailSummaryShareBounds(detailSplitHeight)

  useEffect(() => {
    setDetailSummaryShare(current => clampDetailSummaryShare(current, detailShareBounds))
  }, [detailShareBounds.max, detailShareBounds.min])

  useEffect(() => () => {
    if (scrollbarHideTimer.current !== undefined) window.clearTimeout(scrollbarHideTimer.current)
  }, [])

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

  const onDetailSplitterLostPointerCapture = () => {
    detailSplitterDrag.current = undefined
    setDetailSplitterDragging(false)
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

  const onDetailPanelLostPointerCapture = () => {
    detailPanelDrag.current = undefined
    setDetailPanelResizing(false)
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

  return {
    detailSplitRef,
    detailPanelRef,
    detailPointerActive,
    detailSummaryShare,
    detailSplitHeight,
    detailSplitterDragging,
    detailPanelWidth,
    detailPanelResizing,
    detailShareBounds,
    panelMinWidth: DETAIL_PANEL_MIN_WIDTH,
    panelMaxWidth: detailPanelMaxWidth,
    splitterHeight: DETAIL_SPLITTER_HEIGHT,
    onDetailSplitterPointerDown,
    onDetailSplitterPointerMove,
    stopDetailSplitterDrag,
    onDetailSplitterLostPointerCapture,
    onDetailSplitterKeyDown,
    onDetailPanelPointerDown,
    onDetailPanelPointerMove,
    stopDetailPanelResize,
    onDetailPanelLostPointerCapture,
    onDetailPanelKeyDown,
    revealDetailScrollbars,
  }
}
