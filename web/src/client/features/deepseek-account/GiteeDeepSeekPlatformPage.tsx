/** Desktop's native DeepSeek Platform view, owned by the Gitee account page. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, IconChevronLeftOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WorkbenchSlotInjected } from '../../WorkbenchSlotInjected.ts'
import type { NS } from '../../locales.ts'
import css from './GiteeDeepSeekPlatformPage.module.css'

type Props = PropsRuntime<'shell.overlay'> & PropsLocale<typeof NS> & InjectFace<WorkbenchSlotInjected>

export function GiteeDeepSeekPlatformPage({ t, useDeepSeekPlatformPage, useDocumentPortal, deepSeekPlatform, closeDeepSeekPlatformPage }: Props) {
  const Portal = useDocumentPortal()
  const claim = useDeepSeekPlatformPage(value => value)
  if (claim.page === null || deepSeekPlatform === undefined) return null
  return <Portal><PlatformOverlay page={claim.page} bridge={deepSeekPlatform} closePage={closeDeepSeekPlatformPage} t={t} /></Portal>
}

function PlatformOverlay({ page, bridge, closePage, t }: {
  readonly page: 'usage' | 'top-up'
  readonly bridge: NonNullable<WorkbenchSlotInjected['deepSeekPlatform']>
  readonly closePage: () => void
  readonly t: Props['t']
}) {
  const layer = useRef<HTMLDivElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState<'loading' | 'loaded' | 'failed'>('loading')

  useLayoutEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null
    const background = Array.from(document.body.children as HTMLCollectionOf<HTMLElement>)
      .filter(element => !element.contains(layer.current) && !element.hasAttribute('data-window-controls'))
      .map(acquireOverlayInert)
    back.current?.focus()
    return () => {
      for (const release of background) release()
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [])

  useLayoutEffect(() => { back.current?.focus() }, [page, attempt])
  useEffect(() => {
    const element = viewport.current
    if (element === null) return
    let closed = false
    const bounds = () => {
      const rect = element.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    }
    const fail = () => { if (!closed) setStatus('failed') }
    setStatus('loading')
    void bridge.open(page, bounds()).then(() => { if (!closed) setStatus('loaded') }, fail)
    const observer = new ResizeObserver(() => { void bridge.setBounds(bounds()).catch(fail) })
    observer.observe(element)
    return () => {
      closed = true
      observer.disconnect()
      void bridge.close().catch(() => {})
    }
  }, [bridge, page, attempt])

  const retry = useCallback(() => { setAttempt(value => value + 1) }, [])
  const backLabel = t('deepSeekBackToWorkbench')
  return <div ref={layer} className={css.overlay} role="dialog" aria-modal="true" aria-label={backLabel}
    data-shortcut-modal="platform">
    <header className={css.header} data-window-drag>
      <div className={css.controls}>
        <span className={css.trafficLights} aria-hidden="true" />
        <button ref={back} className={css.back} onClick={closePage}>
          <IconChevronLeftOutlineRegular size={16} />{backLabel}
        </button>
      </div>
    </header>
    <div ref={viewport} className={css.viewport}>
      {status !== 'loaded' && <div className={css.status} role="status" aria-label={status === 'loading' ? t('deepSeekLoading') : undefined}>
        {status === 'failed' ? <>
          <span className={css.failure}>{t('deepSeekFailed')}</span>
          <Button variant="outline" className={css.retry} onClick={retry}>{t('deepSeekRetry')}</Button>
        </> : <span className={css.spinner} aria-hidden="true" />}
      </div>}
    </div>
  </div>
}

const overlayOwners = new WeakMap<HTMLElement, { count: number; previous: boolean }>()

function acquireOverlayInert(element: HTMLElement): () => void {
  const state = overlayOwners.get(element) ?? { count: 0, previous: element.inert }
  state.count++
  overlayOwners.set(element, state)
  element.inert = true
  let released = false
  return () => {
    if (released) return
    released = true
    if (--state.count === 0) {
      element.inert = state.previous
      overlayOwners.delete(element)
    }
  }
}
