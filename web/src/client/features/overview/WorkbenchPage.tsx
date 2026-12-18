/** Project overview panel for onboarding, recovery and the selected project. */
import { useEffect } from 'react'
import { IconBranchOutlineRegular, IconFolderOpenOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { WorkbenchSlotInjected } from '../../WorkbenchSlotInjected.ts'
import type { NS } from '../../locales.ts'
import { SetupViews } from '../setup/SetupViews.tsx'
import { useWorkbenchSnapshot } from '../../workbenchStore.ts'
import css from './WorkbenchPage.module.css'

export type WorkbenchPageProps =
  & PropsRuntime<'main'>
  & PropsRenderFactories
  & PropsLocale<typeof NS>
  & InjectFace<WorkbenchSlotInjected>

export function WorkbenchPage({ store, t, renderFactorySlot }: WorkbenchPageProps) {
  const snap = useWorkbenchSnapshot(store)

  useEffect(() => {
    store.onMainMounted()
  }, [store])

  if (snap.phase !== 'workbench') {
    return <SetupViews store={store} t={t} renderFactorySlot={renderFactorySlot} />
  }

  const active = snap.activeProject
  if (!active) return null
  const repositories = snap.projectData?.repositories ?? []

  return (
    <main className={css.page}>
      <header className={css.header} data-window-drag>
        <span>{active.enterprise.name}</span>
        <h1>{active.program.name}</h1>
        {active.program.description ? <p>{active.program.description}</p> : null}
      </header>
      <p className={css.description}>{t('overviewDescription')}</p>
      <div className={css.summary}>
        <section className={css.card}>
          <div className={css.cardTitle}><IconBranchOutlineRegular size={15} /><h2>{t('panelRepositories')}</h2></div>
          <strong>{repositories.length}</strong>
          <p>{t('overviewRepositoriesSummary', { count: repositories.length })}</p>
        </section>
        <section className={css.card}>
          <div className={css.cardTitle}><IconFolderOpenOutlineRegular size={15} /><h2>{t('repositoriesLocalPath')}</h2></div>
          <code>{active.binding.localRootPath}</code>
        </section>
      </div>
    </main>
  )
}
