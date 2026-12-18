/** Loading and recovery screens for a stored project setup. */
import { Button, IconRefreshOutlineRegular, StateDot, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { cx } from '../../cx.ts'
import { useWorkbenchSnapshot } from '../../workbenchStore.ts'
import { FailureBanner, SetupProgress, currentSetupStep, setupCss as css, type SetupViewProps } from './setupShared.tsx'

export function RecoveryViews({ store, t }: SetupViewProps) {
  const snap = useWorkbenchSnapshot(store)
  const activeStep = currentSetupStep(snap.phase, snap.recoveryError?.kind)
  // Keep startup recovery visibly busy until bootstrap settles into the workbench or an actionable error.
  if (snap.phase === 'booting' || snap.phase === 'recovering') {
    return (
      <section className={css.stage} aria-busy="true">
        <div className={css.card}>
          <SetupProgress activeStep={activeStep} t={t} />
          <div className={css.header}>
            <span className={css.kicker}>{t('brandSubtitle')}</span>
            <h1 className={css.title}>{t('panel')}</h1>
          </div>
          <div className={css.loadingBlock} role="status">
            <StateDot state="ongoing" size={14} />
            <span>{snap.phase === 'recovering' ? t('loadingRecover') : t('loadingStatus')}</span>
          </div>
        </div>
      </section>
    )
  }

  if (snap.phase !== 'recovery-error') return null

  const failure = snap.error ?? snap.recoveryError
  const recent = snap.persisted.recentProject
  const recentLabel = recent?.enterpriseName && recent?.programName
    ? recent.enterpriseName + ' / ' + recent.programName
    : undefined
  const loadingChoices = snap.busyAction === 'enterprises' || snap.busyAction === 'programs'

  return (
    <section className={css.stage}>
      <div className={css.card}>
        <SetupProgress activeStep={activeStep} t={t} />
        <div className={css.header}>
          <div className={css.kickerRow}>
            <span className={css.kicker}>{t('brandSubtitle')}</span>
            {recentLabel ? <Tag tone="neutral">{recentLabel}</Tag> : null}
          </div>
          <h1 className={css.title}>{t('recoveryErrorTitle')}</h1>
        </div>
        {failure ? <FailureBanner message={failure.message} /> : null}
        {loadingChoices ? (
          <div className={css.loadingBlock} role="status">
            <StateDot state="ongoing" size={14} />
            <span>{t('loadingProjectChoices')}</span>
          </div>
        ) : null}
        <div className={cx(css.actions, css.actionsSpread)}>
          <Button variant="ghost" size="sm" disabled={snap.busyAction !== null} onClick={() => { void store.goToEnterprises() }}>
            {t('recoveryPickProject')}
          </Button>
          <div className={css.actions}>
            {failure?.kind === 'unauthorized' ? (
              <Button variant="primary" size="sm" onClick={() => { void store.logout() }}>
                {t('recoveryReauth')}
              </Button>
            ) : null}
            {failure?.kind === 'mcp-token-required' || failure?.kind === 'forbidden' ? (
              <Button variant="primary" size="sm" onClick={() => { store.goToMcpStep('recover') }}>
                {t('recoveryFixToken')}
              </Button>
            ) : null}
            {failure?.kind !== 'unauthorized' && failure?.kind !== 'mcp-token-required' ? (
              <Button
                variant="primary"
                size="sm"
                icon={<IconRefreshOutlineRegular size={14} />}
                disabled={snap.busyAction !== null}
                onClick={() => { void store.bootstrap() }}
              >
                {t('recoveryRetry')}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  )
}
