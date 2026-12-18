/** Shared lazy loading, retry, and empty states for detail tabs. */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { WorkItemDetailSection } from '../../types.ts'
import type { WorkbenchStore } from '../../workbenchStore.ts'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from '../../locales.ts'
import { DetailRecords } from './presentation.tsx'
import css from './GiteeWorkItemsPage.module.css'

/** Keep lazy detail loading, retry, and empty states consistent across tabs. */
export function renderDetailSection(
  section: WorkItemDetailSection,
  value: unknown,
  emptyLabel: string,
  snapshot: ReturnType<WorkbenchStore['getSnapshot']>,
  onRetry: () => void,
  t: PropsLocale<typeof NS>['t'],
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
