/** Browser entry of the Gitee Enterprise project workbench integrated into DSH's native shell. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-account/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { createWorkbenchApi } from './api.ts'
import { GiteeKnowledgePage } from './features/knowledge/GiteeKnowledgePage.tsx'
import {
  createPanelLabel,
  createRepositoryCount,
  createWorkItemCount,
  BUGS_PANEL_ID,
  BugsPanelIcon,
  KNOWLEDGE_PANEL_ID,
  KnowledgePanelIcon,
  OVERVIEW_PANEL_ID,
  OverviewPanelIcon,
  REPOSITORIES_PANEL_ID,
  RepositoriesPanelIcon,
  REQUIREMENTS_PANEL_ID,
  RequirementsPanelIcon,
  TASKS_PANEL_ID,
  TasksPanelIcon,
} from './features/sidebar/GiteeMainPanels.tsx'
import { GiteeRepositoriesPage } from './features/repositories/GiteeRepositoriesPage.tsx'
import { GiteeAccountSettingsLauncher, GiteeAccountSettingsSection, GiteeSettingsIcon } from './features/account/GiteeAccountSettingsSection.tsx'
import { GiteeDeepSeekAccountIcon, GiteeDeepSeekAccountSection } from './features/deepseek-account/GiteeDeepSeekAccountSection.tsx'
import { GiteeDeepSeekPlatformPage } from './features/deepseek-account/GiteeDeepSeekPlatformPage.tsx'
import type { WorkbenchSlotInjected } from './WorkbenchSlotInjected.ts'
import { GiteeBugsPage, GiteeRequirementsPage, GiteeTasksPage } from './features/work-items/GiteeWorkItemsPage.tsx'
import { GiteeSidebar } from './features/sidebar/GiteeSidebar.tsx'
import { WorkItemSessionMarker } from './features/work-items/WorkItemSessionMarker.tsx'
import { WORK_ITEM_SESSION_SCOPE_SLOTS, WorkItemSessionScope } from './features/work-items/WorkItemSessionScope.tsx'
import { GiteeBrandMark, GiteeBrandName } from './features/sidebar/GiteeSidebarSlots.tsx'
import { en, NS, zh, type WorkbenchLocaleKey } from './locales.ts'
import { WorkbenchPage } from './features/overview/WorkbenchPage.tsx'
import {
  createWorkbenchStore,
  type WorkbenchBridge,
} from './workbenchStore.ts'

export { PANEL_ID } from './workbenchStore.ts'
export type { WorkbenchLocaleKey } from './locales.ts'
export type { WorkbenchPageProps } from './features/overview/WorkbenchPage.tsx'
export type { WorkbenchSlotInjected } from './WorkbenchSlotInjected.ts'
export type { WorkbenchBridge, WorkbenchStore } from './workbenchStore.ts'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    giteeWorkbench: unknown
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    giteeWorkbench: WorkbenchLocaleKey
  }
}

/** Client services required before mounting the Gitee workbench in native DSH surfaces. */
export const inject = [
  'slots', 'locale', 'layout', 'workspaces', 'uiWorkspace', 'sessions', 'uiSession.sessionStatus', 'contextMenus',
  'remote', 'remote.account', 'accountUi', 'remoteAccess',
]

function createBridge(ctx: Context): WorkbenchBridge {
  return {
    api: createWorkbenchApi(),
    createWorkspace: input => ctx.workspaces.create(input),
    connectWorkspace: workspaceId => ctx.uiWorkspace.connectWorkspace(workspaceId),
    createSession: (workspaceId, sessionId) => ctx.sessions.create({ workspaceId, sessionId }),
    retainSession: sessionId => ctx.sessions.retain(sessionId, { source: 'giteeWorkbench', facets: { conversation: true } }),
    sendSessionMessage: async (sessionId, text) => {
      await ctx.sessions.using(sessionId, { source: 'giteeWorkbench' }, async reference => {
        const binding = await reference.ready
        const result = await binding.session.prompt([{ type: 'text', text }], 'queue')
        if (!result.ok) throw new Error(result.error.message)
      })
    },
    refreshSessions: () => ctx.sessions.refresh(),
    startSession: (workspaceId, options) => { ctx.uiWorkspace.startSession(workspaceId, options) },
    openSession: (sessionId) => { ctx.uiWorkspace.openSession(sessionId) },
    forkSession: (sessionId, onCreated) => ctx.uiWorkspace.forkSession(sessionId, onCreated, { allowMigration: false }),
    archiveSession: sessionId => ctx.uiWorkspace.archiveSession(sessionId),
    unarchiveSession: sessionId => ctx.uiWorkspace.unarchiveSession(sessionId),
    pinSession: sessionId => ctx.uiWorkspace.pinSession(sessionId),
    unpinSession: sessionId => ctx.uiWorkspace.unpinSession(sessionId),
    selectPanel: (panelId) => { ctx.layout.selectPanel(panelId) },
    openRightbar: (track, fullscreen) => { ctx.layout.openRightbar(track, fullscreen) },
    closeRightbar: () => { ctx.layout.closeRightbar() },
    toggleSidebar: () => { ctx.layout.toggleSidebar() },
  }
}

/** Register Gitee content in native DSH sidebar, settings, and right-bar slots. */
export function apply(ctx: Context): void {
  ctx.effect(
    () => ctx.locale.register(NS, { zh, en }),
    'gitee-ent-workbench: dictionaries',
  )

  const bridge = createBridge(ctx)
  const store = createWorkbenchStore(bridge)
  const nativePlatform = (globalThis as typeof globalThis & { dshPlatform?: WorkbenchSlotInjected['deepSeekPlatform'] }).dshPlatform
  const initialAccount = ctx.accountUi.getSnapshot()
  let accountPanelSnapshot: import('./WorkbenchSlotInjected.ts').DeepSeekAccountSettingsSnapshot = {
    ...initialAccount, details: undefined, revision: 0,
  }
  const accountPanelListeners = new Set<() => void>()
  const publishAccountPanel = (snapshot: import('./WorkbenchSlotInjected.ts').DeepSeekAccountSettingsSnapshot): void => {
    accountPanelSnapshot = snapshot
    for (const listener of accountPanelListeners) listener()
  }
  let accountRequestRevision = 0
  let accountRefresh: Promise<void> | undefined
  let platformPage: import('./WorkbenchSlotInjected.ts').DeepSeekPlatformPageSnapshot = { page: null }
  let platformPageOwner: ((reason: 'returned' | 'superseded') => void) | undefined
  let platformPageToken: object | undefined
  const publishPlatformPage = (page: 'usage' | 'top-up' | null): void => {
    platformPage = { page }
    for (const listener of accountPanelListeners) listener()
  }
  const refreshDeepSeekAccount = (): Promise<void> => {
    if (accountPanelSnapshot.view?.status !== 'credential-stored') return Promise.resolve()
    if (accountRefresh !== undefined) return accountRefresh
    const revision = accountRequestRevision
    const read = async <K extends 'profile' | 'balance'>(field: K): Promise<void> => {
      try {
        const result = field === 'profile'
          ? await ctx.remote.account.getProfile(ctx.accountUi.clientMetadata(ctx.locale.getSnapshot().active))
          : await ctx.remote.account.getBalance(ctx.accountUi.clientMetadata(ctx.locale.getSnapshot().active))
        if (!result.ok) throw result.error
        if (revision === accountRequestRevision && result.value !== null) {
          publishAccountPanel({ ...accountPanelSnapshot, details: { ...accountPanelSnapshot.details, [field]: result.value } })
        }
      } catch {
        if (revision === accountRequestRevision) {
          publishAccountPanel({ ...accountPanelSnapshot, details: { ...accountPanelSnapshot.details, [field]: { status: 'failed' } } })
        }
      }
    }
    const request = Promise.all([read('profile'), read('balance')]).then(() => undefined)
    accountRefresh = request
    void request.finally(() => { if (accountRefresh === request) accountRefresh = undefined })
    return request
  }
  const slotInjected: WorkbenchSlotInjected = {
    store, bridge, openSettings: sectionId => { store.openSettings(sectionId) }, hooks: {
      deepSeekAccountPanel: {
        getSnapshot: () => accountPanelSnapshot,
        subscribe: listener => { accountPanelListeners.add(listener); return () => { accountPanelListeners.delete(listener) } },
      },
      deepSeekPlatformPage: {
        getSnapshot: () => platformPage,
        subscribe: listener => { accountPanelListeners.add(listener); return () => { accountPanelListeners.delete(listener) } },
      },
    }, refreshDeepSeekAccount,
    openDeepSeekSignIn: () => { ctx.get('accountSignIn')?.open() },
    openDeepSeekPlatformPage: (page, onClose) => {
      if (nativePlatform === undefined) return undefined
      const previous = platformPageOwner
      const own = {}
      platformPageToken = own
      platformPageOwner = onClose
      publishPlatformPage(page)
      previous?.('superseded')
      return () => {
        if (platformPageToken !== own) return
        platformPageToken = undefined
        platformPageOwner = undefined
        publishPlatformPage(null)
      }
    },
    ...(nativePlatform === undefined ? {} : { deepSeekPlatform: nativePlatform }),
    closeDeepSeekPlatformPage: () => {
      if (platformPage.page === null) return
      const retiring = platformPageOwner
      platformPageToken = undefined
      platformPageOwner = undefined
      publishPlatformPage(null)
      retiring?.('returned')
    },
    deepSeekAccount: {
      hasRunningTasks: async () => {
        const result = await ctx.remote.account.hasRunningAccountTasks()
        if (!result.ok) throw new Error('DeepSeek running task check failed')
        return result.value
      },
      signOut: async () => {
        const result = await ctx.remote.account.signOut(ctx.accountUi.clientMetadata(ctx.locale.getSnapshot().active))
        if (!result.ok) throw result.error
      },
    },
  }
  const t = ctx.locale.bind(NS)
  ctx.remoteAccess.whenAccess('account/watch', () => {
    const initialAccount = ctx.accountUi.getSnapshot()
    if (accountPanelSnapshot.view === undefined && initialAccount.view !== undefined) {
      publishAccountPanel({ ...accountPanelSnapshot, ...initialAccount, details: undefined, revision: accountPanelSnapshot.revision + 1 })
    }
    const releaseAccountChange = ctx.on('account-ui/change', (state, reset) => {
      if (reset) {
        accountRequestRevision++
        accountRefresh = undefined
      }
      publishAccountPanel({
        ...accountPanelSnapshot,
        view: state.view,
        ...(reset ? { details: undefined } : {}),
        failed: state.failed,
        revision: accountPanelSnapshot.revision + (reset ? 1 : 0),
      })
    })
    const releaseAccountSection = ctx.slots.inject('settings.section', function* () {
      yield ctx.slots.register({
        name: 'settings.section',
        id: 'account',
        order: -10,
        priority: -1,
        label: () => t('deepSeekAccountNav'),
        locale: NS,
        inject: () => slotInjected,
      }, GiteeDeepSeekAccountSection)
    })
    const releaseAccountIcon = ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
      name: 'settings.section.icon', id: 'account', priority: -1,
    }, GiteeDeepSeekAccountIcon))
    return () => {
      releaseAccountIcon()
      releaseAccountSection()
      releaseAccountChange()
      accountRequestRevision++
      accountRefresh = undefined
      platformPageToken = undefined
      platformPageOwner = undefined
      publishPlatformPage(null)
      publishAccountPanel({ view: undefined, details: undefined, failed: false, revision: accountPanelSnapshot.revision + 1 })
    }
  })
  ctx.effect(() => ctx.contextMenus.register({
    id: 'gitee-workbench-fork',
    target: 'session',
    order: 275,
    resolve: target => {
      const isWorkItemSession = Object.values(store.getSnapshot().workItemSessions)
        .some(sessionIds => sessionIds.includes(target.sessionId))
      return isWorkItemSession ? [{
        id: 'fork-work-item',
        label: t('workItemFork'),
        failureLabel: t('workItemForkFailed'),
        run: async () => {
          await bridge.forkSession(target.sessionId, childSessionId => {
            void store.bindForkedWorkItemSession(target.sessionId, childSessionId).catch(() => undefined)
          })
        },
      }] : []
    },
  }), 'gitee-ent-workbench: fork work-item session')
  ctx.effect(() => {
    const disposers = Object.values(WORK_ITEM_SESSION_SCOPE_SLOTS).map(name => ctx.slots.inject(name, function* () {
      yield ctx.slots.register({ name }, WorkItemSessionScope)
    }))
    return () => { for (const dispose of disposers) dispose() }
  }, 'gitee-ent-workbench: work-item session scopes')
  ctx.effect(() => () => store.dispose(), 'gitee-ent-workbench: store')
  void store.bootstrap()

  ctx.slots.inject('main', () => {
    const dispose = ctx.slots.register({
      name: 'main',
      key: OVERVIEW_PANEL_ID,
      locale: NS,
      inject: () => slotInjected,
    }, WorkbenchPage)
    queueMicrotask(() => {
      try {
        store.onMainMounted()
      } catch {
        // Ignore if layout was already disposed before microtask flushed.
      }
    })
    return dispose
  })

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'gitee-deepseek-platform-page', locale: NS,
    inject: () => slotInjected,
  }, GiteeDeepSeekPlatformPage))

  /** Reconcile project navigation inside the live DSH main-panel declaration. */
  ctx.slots.inject('main', function* () {
    const projectPanelDisposers: Array<() => void> = []
    const projectPanelInjectionDisposers: Array<() => void> = []
    let panelsRegistered = false

    const clearProjectPanels = (): void => {
      for (const dispose of projectPanelDisposers.splice(0).reverse()) dispose()
      for (const dispose of projectPanelInjectionDisposers.splice(0).reverse()) dispose()
      panelsRegistered = false
    }

    const registerProjectPanels = (): void => {
      if (panelsRegistered) return

      const RepositoryCount = createRepositoryCount(store)
      const mainRegistrations = [
        () => ctx.slots.register({
          name: 'main',
          key: REPOSITORIES_PANEL_ID,
          locale: NS,
          inject: () => slotInjected,
        }, GiteeRepositoriesPage),
        () => ctx.slots.register({
          name: 'main',
          key: KNOWLEDGE_PANEL_ID,
          locale: NS,
        }, GiteeKnowledgePage),
        () => ctx.slots.register({ name: 'main', key: REQUIREMENTS_PANEL_ID, locale: NS, inject: () => ({ ...slotInjected, category: 'requirement' as const }), children: { [WORK_ITEM_SESSION_SCOPE_SLOTS.requirement]: { kind: 'single', scope: 'session' } } }, GiteeRequirementsPage),
        () => ctx.slots.register({ name: 'main', key: TASKS_PANEL_ID, locale: NS, inject: () => ({ ...slotInjected, category: 'task' as const }), children: { [WORK_ITEM_SESSION_SCOPE_SLOTS.task]: { kind: 'single', scope: 'session' } } }, GiteeTasksPage),
        () => ctx.slots.register({ name: 'main', key: BUGS_PANEL_ID, locale: NS, inject: () => ({ ...slotInjected, category: 'bug' as const }), children: { [WORK_ITEM_SESSION_SCOPE_SLOTS.bug]: { kind: 'single', scope: 'session' } } }, GiteeBugsPage),
      ]

      try {
        for (const register of mainRegistrations) projectPanelDisposers.push(register())
        projectPanelInjectionDisposers.push(ctx.slots.inject('sidebar.panellist', function* () {
          yield ctx.slots.register({
            name: 'sidebar.panellist',
            id: REPOSITORIES_PANEL_ID,
            label: createPanelLabel(t, 'panelRepositories'),
            order: 20,
            locale: NS,
            inject: () => slotInjected,
          }, RepositoriesPanelIcon)
          yield ctx.slots.register({
            name: 'sidebar.panellist',
            id: KNOWLEDGE_PANEL_ID,
            label: createPanelLabel(t, 'panelKnowledge'),
            order: 30,
            locale: NS,
            inject: () => slotInjected,
          }, KnowledgePanelIcon)
          yield ctx.slots.register({ name: 'sidebar.panellist', id: REQUIREMENTS_PANEL_ID, label: createPanelLabel(t, 'filterRequirement'), order: 40, locale: NS, inject: () => slotInjected }, RequirementsPanelIcon)
          yield ctx.slots.register({ name: 'sidebar.panellist', id: TASKS_PANEL_ID, label: createPanelLabel(t, 'filterTask'), order: 50, locale: NS, inject: () => slotInjected }, TasksPanelIcon)
          yield ctx.slots.register({ name: 'sidebar.panellist', id: BUGS_PANEL_ID, label: createPanelLabel(t, 'filterBug'), order: 60, locale: NS, inject: () => slotInjected }, BugsPanelIcon)
        }))
        projectPanelInjectionDisposers.push(ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register({
          name: 'sidebar.panellist.trailing',
          id: REPOSITORIES_PANEL_ID,
          inject: () => slotInjected,
        }, RepositoryCount)))
        const workItemCounts = [
          [REQUIREMENTS_PANEL_ID, 'requirement'],
          [TASKS_PANEL_ID, 'task'],
          [BUGS_PANEL_ID, 'bug'],
        ] as const
        for (const [id, category] of workItemCounts) {
          projectPanelInjectionDisposers.push(ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register({
            name: 'sidebar.panellist.trailing',
            id,
            inject: () => slotInjected,
          }, createWorkItemCount(store, category))))
        }
        panelsRegistered = true
      } catch (error) {
        clearProjectPanels()
        throw error
      }
    }

    const syncProjectPanels = (): void => {
      if (store.getSnapshot().phase === 'workbench') registerProjectPanels()
      else clearProjectPanels()
    }
    const unsubscribe = store.subscribe(syncProjectPanels)
    syncProjectPanels()

    yield () => {
      unsubscribe()
      clearProjectPanels()
    }
  })

  /* Register the overview panel first so setup state has an active panel while other main entries await readiness. */
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: OVERVIEW_PANEL_ID,
    label: createPanelLabel(t, 'panelOverview'),
    order: 10,
    locale: NS,
    inject: () => slotInjected,
  }, OverviewPanelIcon))

  ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({
    name: 'sidebar.brand.mark',
    priority: -100,
    inject: () => slotInjected,
  }, GiteeBrandMark))

  ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({
    name: 'sidebar.brand.name',
    priority: -100,
    locale: NS,
    inject: () => slotInjected,
  }, GiteeBrandName))

  ctx.slots.inject('sidebar.workspaces', () => ctx.slots.register({
    name: 'sidebar.workspaces',
    priority: -100,
    locale: NS,
    inject: () => slotInjected,
  }, GiteeSidebar))

  ctx.slots.inject('sidebar.session.row.trailing', () => ctx.slots.register({
    name: 'sidebar.session.row.trailing',
    id: 'gitee-work-item',
    order: 100,
    locale: NS,
    inject: () => slotInjected,
  }, WorkItemSessionMarker))

  ctx.slots.inject('settings.launcher', () => ctx.slots.register({
    name: 'settings.launcher',
    priority: -100,
    locale: NS,
    inject: () => slotInjected,
  }, GiteeAccountSettingsLauncher))

  ctx.slots.inject('settings.section', function* () {
    yield ctx.slots.register({
      name: 'settings.section',
      id: 'gitee-account',
      order: -20,
      label: () => t('giteeAccountSettingsTitle'),
      locale: NS,
      inject: () => slotInjected,
    }, GiteeAccountSettingsSection)
  })
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
    name: 'settings.section.icon',
    id: 'gitee-account',
    locale: NS,
  }, GiteeSettingsIcon))

}
