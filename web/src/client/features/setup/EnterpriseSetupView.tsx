/** Enterprise selection and account state for the enterprise step. */
import { Button, IconChevronRightOutlineRegular, IconRefreshOutlineRegular, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { cx } from '../../cx.ts'
import { useWorkbenchSnapshot } from '../../workbenchStore.ts'
import { FailureBanner, SetupProgress, currentSetupStep, setupCss as css, type SetupViewProps } from './setupShared.tsx'

export function EnterpriseSetupView({ store, t }: SetupViewProps) {
  const snap = useWorkbenchSnapshot(store)
  // Enterprise choices arrive after OAuth and remain attached to the selected account.
  const activeStep = currentSetupStep(snap.phase, snap.recoveryError?.kind)
  const displayUser = snap.user?.name || snap.user?.login

  return (
    <section className={css.stage}>
      <div className={css.card}>
        <SetupProgress activeStep={activeStep} t={t} />
        <div className={css.header}>
          <div className={css.kickerRow}>
            <span className={css.kicker}>{t('brandSubtitle')}</span>
            {displayUser ? <Tag tone="success">{displayUser}</Tag> : null}
          </div>
          <h1 className={css.title}>{t('enterpriseTitle')}</h1>
          <p className={css.desc}>{t('enterpriseDesc')}</p>
        </div>

        {snap.oauthNotice === 'success' ? (
          <div className={cx(css.banner, css.bannerSuccess)} role="status">{t('oauthSuccessBanner')}</div>
        ) : null}
        {snap.error ? <FailureBanner message={snap.error.message} /> : null}

        {snap.enterprises.length === 0 ? (
          <div className={css.emptyState}>{t('enterpriseEmpty')}</div>
        ) : (
          <ul className={css.list}>
            {snap.enterprises.map(enterprise => (
              <li key={enterprise.id}>
                <button
                  type="button"
                  className={css.choiceButton}
                  disabled={snap.busyAction !== null}
                  onClick={() => { void store.chooseEnterprise(enterprise) }}
                >
                  <div className={css.choiceMeta}>
                    <span className={css.choiceTitle}>{enterprise.name}</span>
                    <span className={css.choiceSub}>
                      {enterprise.path ? `${enterprise.path} · ID ${enterprise.id}` : `ID ${enterprise.id}`}
                    </span>
                  </div>
                  <IconChevronRightOutlineRegular size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className={cx(css.actions, css.actionsSpread)}>
          <Button variant="ghost" size="sm" onClick={() => { void store.logout() }}>
            {t('navLogout')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            icon={<IconRefreshOutlineRegular size={14} />}
            disabled={snap.busyAction !== null}
            onClick={() => { void store.goToEnterprises() }}
          >
            {t('enterpriseReload')}
          </Button>
        </div>
      </div>
    </section>
  )
}
