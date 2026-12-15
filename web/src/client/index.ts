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
import type {} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { createWorkbenchApi } from './api.ts'
import { GiteeKnowledgePage } from './GiteeKnowledgePage.tsx'
import {
  createPanelLabel,
  createRepositoryCount,
  KNOWLEDGE_PANEL_ID,
  KnowledgePanelIcon,
  OVERVIEW_PANEL_ID,
  OverviewPanelIcon,
  REPOSITORIES_PANEL_ID,
  RepositoriesPanelIcon,
} from './GiteeMainPanels.tsx'
import { GiteeRightbar } from './GiteeRightbar.tsx'
import { GiteeRepositoriesPage } from './GiteeRepositoriesPage.tsx'
import { GiteeAccountSettingsLauncher, GiteeAccountSettingsSection, GiteeSettingsIcon } from './GiteeAccountSettingsSection.tsx'
import { GiteeSidebar, type WorkbenchSlotInjected } from './GiteeSidebar.tsx'
import { GiteeBrandMark, GiteeBrandName } from './GiteeSidebarSlots.tsx'
import { en, NS, zh, type WorkbenchLocaleKey } from './locales.ts'
import { WorkbenchPage } from './WorkbenchPage.tsx'
import {
  createWorkbenchStore,
  type WorkbenchBridge,
} from './workbenchStore.ts'

export { PANEL_ID } from './workbenchStore.ts'
export type { WorkbenchLocaleKey } from './locales.ts'
export type { WorkbenchPageProps } from './WorkbenchPage.tsx'
export type { WorkbenchSlotInjected } from './GiteeSidebar.tsx'
export type { WorkbenchBridge, WorkbenchStore } from './workbenchStore.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    giteeWorkbench: WorkbenchLocaleKey
  }
}

/** Client services required before mounting the Gitee workbench in native DSH surfaces. */
export const inject = ['slots', 'locale', 'layout', 'workspaces', 'uiWorkspace', 'sessions', 'uiSession.sessionStatus']

function createBridge(ctx: Context): WorkbenchBridge {
  return {
    api: createWorkbenchApi(),
    createWorkspace: input => ctx.workspaces.create(input),
    refreshSessions: () => ctx.sessions.refresh(),
    startSession: (workspaceId, options) => { ctx.uiWorkspace.startSession(workspaceId, options) },
    openSession: (sessionId) => { ctx.uiWorkspace.openSession(sessionId) },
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
    'gitee-ent-workbench-web: dictionaries',
  )

  const bridge = createBridge(ctx)
  const store = createWorkbenchStore(bridge)
  const slotInjected: WorkbenchSlotInjected = { store, bridge }
  const t = ctx.locale.bind(NS)
  ctx.effect(() => () => store.dispose(), 'gitee-ent-workbench-web: store')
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
        }))
        projectPanelInjectionDisposers.push(ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register({
          name: 'sidebar.panellist.trailing',
          id: REPOSITORIES_PANEL_ID,
          inject: () => slotInjected,
        }, RepositoryCount)))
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

  ctx.slots.inject('settings.launcher', () => ctx.slots.register({
    name: 'settings.launcher',
    locale: NS,
    inject: () => slotInjected,
  }, GiteeAccountSettingsLauncher))

  ctx.slots.inject('settings.section', function* () {
    yield ctx.slots.register({
      name: 'settings.section',
      id: 'gitee-account',
      order: -10,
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

  ctx.slots.inject('rightbar', () => ctx.slots.register({
    name: 'rightbar',
    priority: -100,
    locale: NS,
    inject: () => slotInjected,
  }, GiteeRightbar))
}
