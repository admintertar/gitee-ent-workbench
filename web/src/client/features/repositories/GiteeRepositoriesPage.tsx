/** Main panel listing repositories linked to the active Gitee project. */
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from '../../locales.ts'
import type { WorkbenchSlotInjected } from '../../WorkbenchSlotInjected.ts'
import { OVERVIEW_PANEL_ID, useWorkbenchSnapshot } from '../../workbenchStore.ts'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './GiteeRepositoriesPage.module.css'

export type GiteeRepositoriesPageProps =
  & PropsRuntime<'main'>
  & PropsLocale<typeof NS>
  & InjectFace<WorkbenchSlotInjected>

function safeExternalUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  try {
    const url = new URL(raw)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : undefined
  } catch {
    return undefined
  }
}

export function GiteeRepositoriesPage({ store, bridge, t }: GiteeRepositoriesPageProps) {
  const snap = useWorkbenchSnapshot(store)
  const repositories = snap.projectData?.repositories ?? []
  const active = snap.activeProject

  return (
    <main className={css.page}>
      <header className={css.header} data-window-drag>
        <div>
          <h1>{t('panelRepositories')}</h1>
          {active ? <p>{`${active.enterprise.name} / ${active.program.name}`}</p> : null}
        </div>
      </header>
      {repositories.length === 0 ? (
        <section className={css.emptyState}>
          <p className={css.empty}>{t('repositoriesEmpty')}</p>
          {snap.phase === 'workbench' ? (
            <Button variant="ghost" size="sm" onClick={() => { bridge.selectPanel(OVERVIEW_PANEL_ID) }}>
              {t('panelOverview')}
            </Button>
          ) : null}
        </section>
      ) : (
        <ul className={css.list}>
          {repositories.map(repo => (
            <li key={repo.id} className={css.repository}>
              <div className={css.nameLine}>
                {safeExternalUrl(repo.webUrl) ? (
                  <a href={safeExternalUrl(repo.webUrl)} target="_blank" rel="noopener noreferrer">{repo.fullName ?? repo.name}</a>
                ) : <strong>{repo.fullName ?? repo.name}</strong>}
                {repo.isPublic === false ? <span>{t('repositoryPrivate')}</span> : null}
              </div>
              <code>{repo.path}</code>
              {active ? <p>{`${t('repositoriesLocalPath')} · ${active.binding.localRootPath}/${repo.path}`}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
