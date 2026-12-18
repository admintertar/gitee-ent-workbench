/** Main panel reserved for the Gitee enterprise knowledge base view. */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from '../../locales.ts'
import css from './GiteeKnowledgePage.module.css'

export type GiteeKnowledgePageProps = PropsRuntime<'main'> & PropsLocale<typeof NS>

export function GiteeKnowledgePage({ t }: GiteeKnowledgePageProps) {
  return (
    <main className={css.page}>
      <header className={css.header} data-window-drag aria-hidden="true" />
      <section className={css.card}>
        <h1>{t('panelKnowledge')}</h1>
        <p>{t('knowledgePlaceholder')}</p>
      </section>
    </main>
  )
}
