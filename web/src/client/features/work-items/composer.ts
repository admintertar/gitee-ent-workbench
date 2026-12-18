/** Composer send finalization and admission coordination. */
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'

/** A send may outlive the panel, so retain its session until submit and binding settle. */
const COMPOSER_ADMISSION_TIMEOUT_MS = 10_000

export function finalizeComposer(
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

/** Bound how long a new draft waits behind a closing Composer with an in-flight send. */
export function composerAdmissionGate(finalizer: Promise<void>, onLateSettle: () => void): Promise<boolean> {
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
