/** Compact marker for native Workspace rows linked to Gitee work items. */
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionRowScheduleOwnerProps } from '@deepseek-ai/dsh-client-ui-workspace/client'
import { Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { NS } from '../../locales.ts'
import type { WorkbenchSlotInjected } from '../../WorkbenchSlotInjected.ts'
import { useWorkbenchSnapshot } from '../../workbenchStore.ts'
import css from './WorkItemSessionMarker.module.css'

type Props = PropsRuntime<'sidebar.session.row.trailing'>
  & PropsLocale<typeof NS>
  & InjectFace<WorkbenchSlotInjected>
  & SessionRowScheduleOwnerProps

export function WorkItemSessionMarker({ sessionId, store }: Props) {
  const snap = useWorkbenchSnapshot(store)
  const itemId = Object.entries(snap.workItemSessions).find(([, ids]) => ids.includes(sessionId))?.[0]
  if (!itemId) return null
  const item = snap.issuePage?.issues.find(issue => String(issue.id) === itemId)
  return <span className={css.marker} data-gitee-work-item-session=""><Tag tone="info">{item?.ident ?? itemId}</Tag></span>
}
