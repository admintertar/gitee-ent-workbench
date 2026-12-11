/** Full-replacement left sidebar for Gitee Enterprise Workbench inside DSH AppFrame. */
import { useMemo } from 'react'
import {
  Button,
  IconBranchOutlineRegular,
  IconFolderOpenOutlineRegular,
  IconNewChatOutlineRegular,
  IconPanelLeftOutlineRegular,
  IconRefreshOutlineRegular,
  IconSearchOutlineRegular,
  IconShieldOutlineRegular,
  Input,
  PathLabel,
  SegmentedTabs,
  Tag,
  Tooltip,
  type SegmentedTab,
  type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  InjectFace,
  PropsLocale,
  PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { cx } from './cx.ts'
import { GiteeAccountLauncher } from './GiteeAccountLauncher.tsx'
import { GiteeIcon } from './GiteeIcon.tsx'
import type { NS } from './locales.ts'
import type { WorkItemCategory } from './types.ts'
import {
  useWorkbenchSnapshot,
  type WorkbenchBridge,
  type WorkbenchPhase,
  type WorkbenchStore,
  type WorkItemFilter,
} from './workbenchStore.ts'
import css from './GiteeSidebar.module.css'

export interface WorkbenchSlotInjected {
  readonly store: WorkbenchStore
  readonly bridge: WorkbenchBridge
}

export type GiteeSidebarProps =
  & PropsRuntime<'sidebar'>
  & PropsLocale<typeof NS>
  & InjectFace<WorkbenchSlotInjected>

function categoryTone(category: WorkItemCategory): TagTone {
  switch (category) {
    case 'requirement':
      return 'info'
    case 'bug':
      return 'danger'
    case 'task':
      return 'success'
    case 'other':
      return 'neutral'
  }
}

function setupStepIndex(phase: WorkbenchPhase): number {
  switch (phase) {
    case 'booting':
    case 'oauth':
      return 0
    case 'enterprises':
      return 1
    case 'mcp-token':
    case 'programs':
      return 2
    case 'bind-directory':
    case 'recovering':
    case 'recovery-error':
      return 3
    case 'workbench':
      return 4
  }
}

export function GiteeSidebar({
  collapsed,
  drawer,
  store,
  bridge,
  t,
  useWorkspaces,
  useSessions,
}: GiteeSidebarProps) {
  const snap = useWorkbenchSnapshot(store)
  const workspaceSnapshot = useWorkspaces(state => state)
  const sessionSnapshot = useSessions(state => state)

  const boundWorkspace = useMemo(() => {
    const active = snap.activeProject
    if (!active) return undefined
    return workspaceSnapshot.items.find(
      item => item.workspaceId === active.binding.workspaceId || item.path === active.binding.localRootPath,
    )
  }, [snap.activeProject, workspaceSnapshot.items])

  const linkedSessions = useMemo(() => {
    if (!boundWorkspace) return []
    const archived = new Set(workspaceSnapshot.archivedSessionIds)
    return boundWorkspace.sessionIds
      .filter(id => !archived.has(id))
      .map(id => sessionSnapshot.byId[id])
      .filter((summary): summary is NonNullable<typeof summary> => summary !== undefined && !summary.blank)
  }, [boundWorkspace, sessionSnapshot.byId, workspaceSnapshot.archivedSessionIds])

  const issues = snap.issuePage?.issues ?? []
  const counts = useMemo(() => {
    let requirement = 0
    let task = 0
    let bug = 0
    for (const item of issues) {
      if (item.category === 'requirement') requirement += 1
      else if (item.category === 'task') task += 1
      else if (item.category === 'bug') bug += 1
    }
    return { all: issues.length, requirement, task, bug }
  }, [issues])

  const filteredIssues = useMemo(() => {
    const query = snap.issueQuery.trim().toLowerCase()
    return issues.filter((item) => {
      if (snap.categoryFilter !== 'all' && item.category !== snap.categoryFilter) return false
      if (!query) return true
      return (
        item.title.toLowerCase().includes(query)
        || item.ident.toLowerCase().includes(query)
        || item.stateName.toLowerCase().includes(query)
      )
    })
  }, [issues, snap.categoryFilter, snap.issueQuery])

  const selectedId = useMemo(
    () => (filteredIssues.find(item => item.id === snap.selectedWorkItemId) ?? filteredIssues[0])?.id,
    [filteredIssues, snap.selectedWorkItemId],
  )

  if (collapsed && !drawer) {
    return (
      <aside className={css.rail} aria-label={t('panel')}>
        <Tooltip label={t('panel')} side="right" portal>
          <button type="button" className={css.railBtn} onClick={bridge.toggleSidebar} aria-label={t('panel')}>
            <GiteeIcon size={18} />
          </button>
        </Tooltip>
        {snap.phase === 'workbench' ? (
          <>
            <Tooltip label={t('navNewSession')} side="right" portal>
              <button
                type="button"
                className={css.railBtn}
                onClick={() => { void store.launchWorkItemSession(undefined) }}
                aria-label={t('navNewSession')}
              >
                <IconNewChatOutlineRegular size={16} />
              </button>
            </Tooltip>
            <Tooltip label={t('refreshData')} side="right" portal>
              <button
                type="button"
                className={css.railBtn}
                onClick={() => { void store.refreshActiveProject() }}
                aria-label={t('refreshData')}
              >
                <IconRefreshOutlineRegular size={16} />
              </button>
            </Tooltip>
          </>
        ) : null}
        <div className={css.railSpacer} />
        <div className={css.settingsRailFoot}>
          <GiteeAccountLauncher store={store} t={t} wide={false} />
        </div>
      </aside>
    )
  }

  const active = snap.phase === 'workbench' ? snap.activeProject : undefined
  const repositories = snap.projectData?.repositories ?? []
  const isRefreshing = snap.busyAction === 'refresh' || snap.busyAction === 'issues-page'
  const isCached = Boolean(snap.issuePage?.cached ?? snap.projectData?.cached)
  const hasMorePages = issues.length >= (snap.issuePage?.perPage ?? 50)
  const tabs: [SegmentedTab<WorkItemFilter>, ...SegmentedTab<WorkItemFilter>[]] = [
    { value: 'all', label: `${t('filterAll')}(${counts.all})`, id: 'gw-side-all', panelId: 'gw-side-items' },
    { value: 'requirement', label: `${t('filterRequirement')}(${counts.requirement})`, id: 'gw-side-req', panelId: 'gw-side-items' },
    { value: 'task', label: `${t('filterTask')}(${counts.task})`, id: 'gw-side-task', panelId: 'gw-side-items' },
    { value: 'bug', label: `${t('filterBug')}(${counts.bug})`, id: 'gw-side-bug', panelId: 'gw-side-items' },
  ]
  const currentStep = setupStepIndex(snap.phase)
  const steps = [
    t('oauthTitle'),
    t('enterpriseTitle'),
    `${t('mcpTitle')} / ${t('programTitle')}`,
    t('directoryTitle'),
  ]

  return (
    <aside className={css.sidebar} aria-label={t('panel')}>
      <div className={css.brandBar}>
        <div className={css.brandLeft}>
          <GiteeIcon size={17} />
          <span className={css.brandTitle}>{t('panel')}</span>
        </div>
        <button type="button" className={css.iconBtn} onClick={bridge.toggleSidebar} aria-label={t('panel')}>
          <IconPanelLeftOutlineRegular size={15} />
        </button>
      </div>

      {active === undefined ? (
        <div className={css.stepper}>
          {steps.map((label, idx) => (
            <div
              key={label}
              className={cx(
                css.stepItem,
                idx === currentStep && css.stepActive,
                idx < currentStep && css.stepDone,
              )}
            >
              <span className={css.stepNum}>{idx + 1}</span>
              <span>{label}</span>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className={css.projectBlock}>
        <div className={css.enterpriseRow}>
          <span className={css.enterpriseName}>{active.enterprise.name}</span>
          <Tag tone={isCached ? 'neutral' : 'success'}>
            {isCached ? t('cacheBadgeCached') : t('cacheBadgeLive')}
          </Tag>
        </div>
        <h1 className={css.projectName}>{active.program.name}</h1>
        <button
          type="button"
          className={css.pathBtn}
          title={active.binding.localRootPath}
          onClick={store.goToDirectoryRebind}
        >
          <IconFolderOpenOutlineRegular size={12} />
          <PathLabel path={active.binding.localRootPath} />
        </button>
      </div>

      <div className={css.section}>
        <div className={css.sectionHead}>
          <span className={css.sectionLabel}>{t('navQuickActions')}</span>
          <button
            type="button"
            className={css.handoffLink}
            disabled={isRefreshing}
            onClick={() => { void store.refreshActiveProject() }}
          >
            {isRefreshing ? t('refreshing') : t('refreshData')}
          </button>
        </div>
        <div className={css.quickGrid}>
          <button
            type="button"
            className={cx(css.quickBtn, css.quickBtnFull)}
            disabled={snap.busyAction === 'launch-session'}
            onClick={() => { void store.launchWorkItemSession(undefined) }}
          >
            <IconNewChatOutlineRegular size={13} />
            <span>{t('navNewSession')}</span>
          </button>
          <button type="button" className={css.quickBtn} onClick={store.goToDirectoryRebind}>
            <IconFolderOpenOutlineRegular size={13} />
            <span>{t('navSwitchDirectory')}</span>
          </button>
          <button type="button" className={css.quickBtn} onClick={() => { store.setTokenModalOpen(true) }}>
            <IconShieldOutlineRegular size={13} />
            <span>{t('navMcpSettings')}</span>
          </button>
        </div>
      </div>

      <div className={css.section}>
        <div className={css.sectionHead}>
          <span className={css.sectionLabel}>{`${t('navRepositories')} (${repositories.length})`}</span>
        </div>
        {repositories.length === 0 ? (
          <span className={css.mutedText}>{t('navNoRepositories')}</span>
        ) : (
          <div className={css.repoChips}>
            {repositories.map(repo => (
              <span key={repo.id} className={css.repoChip} title={repo.fullName ?? repo.path}>
                <IconBranchOutlineRegular size={11} />
                <span>{repo.path}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className={css.workItemsHeader}>
        <div className={css.sectionHead}>
          <span className={css.sectionLabel}>{t('navWorkItems')}</span>
          <span className={css.mutedText}>{`${filteredIssues.length}/${issues.length}`}</span>
        </div>
        <SegmentedTabs
          size="sm"
          items={tabs}
          value={snap.categoryFilter}
          onChange={store.setCategoryFilter}
          label={t('navWorkItems')}
        />
        <Input
          icon={<IconSearchOutlineRegular size={14} />}
          value={snap.issueQuery}
          onChange={event => { store.setIssueQuery(event.target.value) }}
          placeholder={t('searchWorkItems')}
        />
      </div>

      <ul id="gw-side-items" className={css.workItemList} role="listbox" aria-label={t('navWorkItems')}>
        {filteredIssues.length === 0 ? (
          <li className={css.mutedText} style={{ padding: '16px 8px', textAlign: 'center' }}>
            {t('workItemsEmpty')}
          </li>
        ) : (
          filteredIssues.map((item) => {
            const selected = selectedId === item.id
            return (
              <li
                key={item.id}
                role="option"
                aria-selected={selected}
                className={cx(css.workItemCard, selected && css.workItemCardSelected)}
              >
                <button
                  type="button"
                  className={css.workItemSelect}
                  onClick={() => {
                    store.setSelectedWorkItemId(item.id)
                    bridge.selectPanel(null)
                    bridge.openRightbar(true, false)
                  }}
                >
                  <div className={css.workItemTop}>
                    <span className={css.workItemIdent}>{item.ident}</span>
                    <Tag tone={categoryTone(item.category)}>{item.typeLabel}</Tag>
                  </div>
                  <span className={css.workItemTitle}>{item.title}</span>
                </button>
                <div className={css.workItemFoot}>
                  <span>{item.assigneeName ? `${item.stateName} · ${item.assigneeName}` : item.stateName}</span>
                  <button
                    type="button"
                    className={css.handoffLink}
                    onClick={() => {
                      store.setSelectedWorkItemId(item.id)
                      void store.launchWorkItemSession(item)
                    }}
                  >
                    {t('launchSessionAction')}
                  </button>
                </div>
              </li>
            )
          })
        )}
      </ul>

      <div className={css.pagination}>
        <Button
          variant="ghost"
          size="sm"
          disabled={snap.issuesPageNumber <= 1 || isRefreshing}
          onClick={() => { void store.changeIssuePage(snap.issuesPageNumber - 1) }}
        >
          {t('pagePrev')}
        </Button>
        <span>{t('pageLabel', { page: snap.issuesPageNumber })}</span>
        <Button
          variant="ghost"
          size="sm"
          disabled={!hasMorePages || isRefreshing}
          onClick={() => { void store.changeIssuePage(snap.issuesPageNumber + 1) }}
        >
          {t('pageNext')}
        </Button>
      </div>

      {linkedSessions.length > 0 ? (
        <div className={css.sessionSection}>
          <span className={css.sectionLabel}>{t('localSessionsTitle')}</span>
          {linkedSessions.slice(0, 6).map(session => (
            <button
              key={session.id}
              type="button"
              className={css.sessionBtn}
              onClick={() => { store.openExistingSession(session.id) }}
            >
              <span>{session.title || session.id}</span>
            </button>
          ))}
        </div>
      ) : null}
        </>
      )}

      <div className={css.settingsFoot}>
        <GiteeAccountLauncher store={store} t={t} wide={true} />
      </div>
    </aside>
  )
}
