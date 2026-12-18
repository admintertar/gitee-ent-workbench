/** Program search and project selection for the active enterprise. */
import type { FormEvent } from 'react'
import { Button, IconChevronRightOutlineRegular, IconLoadingOutlineRegular, IconSearchOutlineRegular, Input, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { cx } from '../../cx.ts'
import { useWorkbenchSnapshot } from '../../workbenchStore.ts'
import { FailureBanner, SetupProgress, currentSetupStep, setupCss as css, type SetupViewProps } from './setupShared.tsx'

export function ProgramSetupView({ store, t }: SetupViewProps) {
  const snap = useWorkbenchSnapshot(store)
  const activeStep = currentSetupStep(snap.phase, snap.recoveryError?.kind)
  const handleSearch = (event: FormEvent) => {
    event.preventDefault()
    if (snap.selectedEnterprise) {
      // Keep the search scoped to the enterprise currently selected in the setup flow.
      void store.loadProgramsList(snap.selectedEnterprise, snap.programSearch)
    }
  }

  return (
    <section className={css.stage}>
      <div className={cx(css.card, css.cardWide)}>
        <SetupProgress activeStep={activeStep} t={t} />
        <div className={css.header}>
          <div className={css.kickerRow}>
            <span className={css.kicker}>{snap.selectedEnterprise?.name ?? t('brandSubtitle')}</span>
            <Tag tone="success">{t('mcpConfiguredBadge')}</Tag>
          </div>
          <h1 className={css.title}>{t('programTitle')}</h1>
          <p className={css.desc}>{t('programDesc')}</p>
        </div>

        {snap.error ? <FailureBanner message={snap.error.message} /> : null}

        <form className={css.toolbarRow} onSubmit={handleSearch}>
          <Input
            className={cx(css.searchWrap)}
            icon={<IconSearchOutlineRegular size={16} />}
            value={snap.programSearch}
            onChange={event => { store.setProgramSearch(event.target.value) }}
            placeholder={t('programSearchPlaceholder')}
          />
          <Button type="submit" variant="outline" size="sm" disabled={snap.busyAction === 'programs'}>
            {snap.busyAction === 'programs' ? <IconLoadingOutlineRegular size={14} /> : t('refreshData')}
          </Button>
        </form>

        {snap.programs.length === 0 ? (
          <div className={css.emptyState}>{t('programEmpty')}</div>
        ) : (
          <ul className={css.list}>
            {snap.programs.map(program => {
              const existingBinding = snap.selectedEnterprise
                ? snap.persisted.bindings[`${snap.selectedEnterprise.id}:${program.id}`]
                : undefined
              return (
                <li key={program.id}>
                  <button
                    type="button"
                    className={css.choiceButton}
                    disabled={snap.busyAction !== null}
                    onClick={() => { void store.chooseProgram(program) }}
                  >
                    <div className={css.choiceMeta}>
                      <span className={css.choiceTitle}>{program.name}</span>
                      <span className={css.choiceSub}>
                        {existingBinding
                          ? `${existingBinding.localRootPath}`
                          : program.description || `Program #${program.id}`}
                      </span>
                    </div>
                    {existingBinding ? <Tag tone="info">{t('navSwitchProject')}</Tag> : <IconChevronRightOutlineRegular size={16} />}
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        <div className={cx(css.actions, css.actionsSpread)}>
          <Button variant="ghost" size="sm" onClick={() => { void store.goToEnterprises() }}>
            {t('programSwitchEnterprise')}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => { store.goToMcpStep('programs') }}>
            {t('navMcpSettings')}
          </Button>
        </div>
      </div>
    </section>
  )
}
