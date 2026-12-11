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
import { GiteeSettingsModal, type SettingsSectionRow, type SettingsSectionsSource } from './GiteeSettingsModal.tsx'
import { GiteeSidebar, type WorkbenchSlotInjected } from './GiteeSidebar.tsx'
import { GiteeBrandMark, GiteeBrandName, GiteeFooterAction } from './GiteeSidebarSlots.tsx'
import { en, NS, zh, type WorkbenchLocaleKey } from './locales.ts'
import { TokenModalOverlay } from './TokenModalOverlay.tsx'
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

/** Client services required before mounting the Gitee workbench full UI replacement. */
export const inject = ['slots', 'locale', 'layout', 'workspaces', 'uiWorkspace']

function resolveSlotLabelText(label: unknown): string | undefined {
  if (typeof label === 'string') return label
  if (typeof label === 'function') {
    const resolved = (label as () => unknown)()
    return typeof resolved === 'string' ? resolved : undefined
  }
  return undefined
}

function createSettingsSectionsSource(ctx: Context): SettingsSectionsSource {
  const compute = (): readonly SettingsSectionRow[] => ctx.slots.entries('settings.section')
    .map(entry => ({
      id: entry.options.id ?? '',
      order: entry.options.order ?? 0,
      label: resolveSlotLabelText(entry.options.label) ?? entry.options.id ?? '',
    }))
    .filter(row => row.id.length > 0)
    .sort((a, b) => a.order - b.order)

  let current = compute()
  return {
    getSnapshot: () => current,
    subscribe: (listener: () => void) => {
      const refresh = () => {
        current = compute()
        listener()
      }
      const offSlots = ctx.slots.subscribe('settings.section', refresh)
      const offLocale = ctx.locale.subscribe(refresh)
      return () => {
        offSlots()
        offLocale()
      }
    },
  }
}

function createBridge(ctx: Context, settingsSections: SettingsSectionsSource): WorkbenchBridge {
  return {
    api: createWorkbenchApi(),
    createWorkspace: input => ctx.workspaces.create(input),
    startSession: (workspaceId, options) => { ctx.uiWorkspace.startSession(workspaceId, options) },
    openSession: (sessionId) => { ctx.uiWorkspace.openSession(sessionId) },
    selectPanel: (panelId) => { ctx.layout.selectPanel(panelId) },
    openRightbar: (track, fullscreen) => { ctx.layout.openRightbar(track, fullscreen) },
    closeRightbar: () => { ctx.layout.closeRightbar() },
    toggleSidebar: () => { ctx.layout.toggleSidebar() },
    settingsSections,
  }
}

/** Fill DSH sidebar seats and mount the Gitee workbench panels and overlays. */
export function apply(ctx: Context): void {
  ctx.effect(
    () => ctx.locale.register(NS, { zh, en }),
    'gitee-ent-workbench-web: dictionaries',
  )

  const settingsSections = createSettingsSectionsSource(ctx)
  const bridge = createBridge(ctx, settingsSections)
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

  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action',
    id: 'gitee-account',
    locale: NS,
    inject: () => slotInjected,
  }, GiteeFooterAction))

  ctx.slots.inject('rightbar', () => ctx.slots.register({
    name: 'rightbar',
    priority: -100,
    locale: NS,
    inject: () => slotInjected,
  }, GiteeRightbar))

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'gitee-workbench.mcp-token',
    locale: NS,
    inject: () => slotInjected,
  }, TokenModalOverlay))

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'gitee-workbench.settings',
    locale: NS,
    inject: () => slotInjected,
  }, GiteeSettingsModal))
}
