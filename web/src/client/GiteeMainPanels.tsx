/** Stable DSH main-panel IDs and decorative panel-list icons. */
import {
  IconBranchOutlineRegular,
  IconDatabaseOutlineRegular,
  IconInfoOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ReactNode } from 'react'
import { useWorkbenchSnapshot, type WorkbenchStore } from './workbenchStore.ts'
import type { NS } from './locales.ts'

export { KNOWLEDGE_PANEL_ID, OVERVIEW_PANEL_ID, REPOSITORIES_PANEL_ID } from './workbenchStore.ts'

export function OverviewPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconInfoOutlineRegular size={size} />
}

export function RepositoriesPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconBranchOutlineRegular size={size} />
}

export function KnowledgePanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconDatabaseOutlineRegular size={size} />
}

export function createRepositoryCount(store: WorkbenchStore) {
  return function RepositoryCount(_props: PropsRuntime<'sidebar.panellist.trailing'>): ReactNode {
    const snap = useWorkbenchSnapshot(store)
    const count = snap.projectData?.repositories.length ?? 0
    return <span>{count}</span>
  }
}

export function createPanelLabel(t: PropsLocale<typeof NS>['t'], key: 'panelOverview' | 'panelRepositories' | 'panelKnowledge') {
  return () => t(key)
}
