/** Stable DSH main-panel IDs and decorative panel-list icons. */
import {
  IconChecklistOutlineRegular,
  IconBranchOutlineRegular,
  IconDatabaseOutlineRegular,
  IconInfoOutlineRegular,
  IconListPenOutlineRegular,
  IconWarningOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ReactNode } from 'react'
import { useWorkbenchSnapshot, type WorkbenchStore } from './workbenchStore.ts'
import css from './GiteeMainPanels.module.css'
import type { NS } from './locales.ts'

export {
  BUGS_PANEL_ID, KNOWLEDGE_PANEL_ID, OVERVIEW_PANEL_ID, REQUIREMENTS_PANEL_ID, REPOSITORIES_PANEL_ID, TASKS_PANEL_ID,
} from './workbenchStore.ts'

export function OverviewPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconInfoOutlineRegular size={size} />
}

export function RepositoriesPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconBranchOutlineRegular size={size} />
}

export function KnowledgePanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconDatabaseOutlineRegular size={size} />
}

export function RequirementsPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconChecklistOutlineRegular size={size} />
}

export function TasksPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconListPenOutlineRegular size={size} />
}

export function BugsPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconWarningOutlineRegular size={size} />
}

export function createRepositoryCount(store: WorkbenchStore) {
  return function RepositoryCount({ wide }: PropsRuntime<'sidebar.panellist.trailing'>): ReactNode {
    const snap = useWorkbenchSnapshot(store)
    const count = snap.projectData?.repositories.length ?? 0
    return <PanelCount wide={wide} count={count} />
  }
}

export function createWorkItemCount(store: WorkbenchStore, category: 'requirement' | 'task' | 'bug') {
  return function WorkItemCount({ wide }: PropsRuntime<'sidebar.panellist.trailing'>): ReactNode {
    const snap = useWorkbenchSnapshot(store)
    const count = snap.projectData?.overview?.categoryCounts?.[category]
    return count === undefined ? null : <PanelCount wide={wide} count={count} />
  }
}

function PanelCount({ wide, count }: { readonly wide: boolean; readonly count: number }): ReactNode {
  return <span className={wide ? undefined : css.collapsedCount}>{count}</span>
}

export function createPanelLabel(t: PropsLocale<typeof NS>['t'], key: 'panelOverview' | 'panelRepositories' | 'panelKnowledge' | 'filterRequirement' | 'filterTask' | 'filterBug') {
  return () => t(key)
}
