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
import { useEffect, useState, type ReactNode } from 'react'
import { useWorkbenchSnapshot, type WorkbenchBridge, type WorkbenchStore } from '../../workbenchStore.ts'
import type { ProjectDataSnapshot } from '../../types.ts'
import type { NS } from '../../locales.ts'
import { issueCacheKey } from '../work-items/browser.ts'

export {
  BUGS_PANEL_ID, KNOWLEDGE_PANEL_ID, OVERVIEW_PANEL_ID, REQUIREMENTS_PANEL_ID, REPOSITORIES_PANEL_ID, TASKS_PANEL_ID,
} from '../../workbenchStore.ts'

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
    // 折叠时隐藏数量，避免数字与图标重叠。
    if (!wide) return null

    const count = snap.projectData?.repositories.length ?? 0
    return <span>{count}</span>
  }
}

export function createWorkItemCount(store: WorkbenchStore, category: 'requirement' | 'task' | 'bug') {
  return function WorkItemCount({ wide, bridge }: PropsRuntime<'sidebar.panellist.trailing'> & { readonly bridge: WorkbenchBridge }): ReactNode {
    const snap = useWorkbenchSnapshot(store)
    const project = snap.projectData
    const enterpriseId = snap.activeProject?.enterprise.id
    const programId = snap.activeProject?.program.id
    const overviewCount = project?.overview?.categoryCounts?.[category]
    const count = overviewCount ?? snap.issuePageCache.findLast(entry =>
      entry.enterpriseId === enterpriseId && entry.programId === programId && entry.category === category
      && entry.search === issueCacheKey() && entry.snapshot.totalCount !== undefined,
    )?.snapshot.totalCount
    const [fallback, setFallback] = useState<{ project: ProjectDataSnapshot; total: number }>()
    const total = count ?? (fallback && fallback.project === project ? fallback.total : undefined)

    // 只为展开时缺少统计的分类查总数。列表的关键词、经办人和状态筛选不影响侧栏。
    useEffect(() => {
      if (!wide || total !== undefined || !project || enterpriseId === undefined || programId === undefined) return
      let cancelled = false
      void bridge.api.listIssues(enterpriseId, programId, { category, page: 1, perPage: 1 }).then(({ totalCount }) => {
        if (!cancelled && totalCount !== undefined) {
          setFallback({ project, total: totalCount })
        }
      }).catch(() => {
        // 补查失败时保留其他分类，下一次项目刷新后重试。
      })
      return () => { cancelled = true }
    }, [wide, total, project, enterpriseId, programId, bridge])

    return wide && total !== undefined ? <span>{total}</span> : null
  }
}

export function createPanelLabel(t: PropsLocale<typeof NS>['t'], key: 'panelOverview' | 'panelRepositories' | 'panelKnowledge' | 'filterRequirement' | 'filterTask' | 'filterBug') {
  return () => t(key)
}
