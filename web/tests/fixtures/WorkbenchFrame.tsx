import { useEffect, useState, type ReactNode } from 'react'
import { render } from '@testing-library/react'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { AccountSnapshot } from '@deepseek-ai/dsh-client-ui-settings-account/client'
import { GiteeSidebar } from '../../src/client/features/sidebar/GiteeSidebar.tsx'
import {
  GiteeAccountSettingsLauncher,
  GiteeAccountSettingsSection,
} from '../../src/client/features/account/GiteeAccountSettingsSection.tsx'
import { GiteeDeepSeekAccountSection } from '../../src/client/features/deepseek-account/GiteeDeepSeekAccountSection.tsx'
import { GiteeBrandMark, GiteeBrandName } from '../../src/client/features/sidebar/GiteeSidebarSlots.tsx'
import { GiteeRepositoriesPage } from '../../src/client/features/repositories/GiteeRepositoriesPage.tsx'
import { GiteeKnowledgePage } from '../../src/client/features/knowledge/GiteeKnowledgePage.tsx'
import type { WorkbenchLocaleKey } from '../../src/client/locales.ts'
import { WorkbenchPage } from '../../src/client/features/overview/WorkbenchPage.tsx'
import { createWorkbenchStore, type WorkbenchBridge, type WorkbenchStore } from '../../src/client/workbenchStore.ts'
import { makeT, emptySessions } from './bridge.ts'

const emptyWorkspaces: WorkspaceSnapshot = {
  phase: 'ready',
  items: [],
  order: [],
  archivedSessionIds: [],
  pinnedSessionIds: [],
} as unknown as WorkspaceSnapshot

/** 模拟 DSH 插槽与设置页切换，卸载时释放工作台订阅。 */
function HarnessFrame({
  store,
  bridge,
  workspaces,
  sessions,
  sessionStatuses,
  dict,
  renderFactorySlot,
  showAccountLauncher,
  openNativeSettings,
  openDeepSeekSignIn,
  deepSeekAccount,
  deepSeekAccountOperations,
}: {
  readonly store: WorkbenchStore
  readonly bridge: WorkbenchBridge
  readonly workspaces: WorkspaceSnapshot
  readonly sessions: SessionListState
  readonly sessionStatuses: ReadonlyMap<string, { readonly running: boolean }>
  readonly dict: Record<WorkbenchLocaleKey, string> | undefined
  readonly renderFactorySlot: ((name: string, props: Record<string, unknown>) => unknown) | undefined
  readonly showAccountLauncher: boolean | undefined
  readonly openNativeSettings: ((sectionId?: string) => void) | undefined
  readonly openDeepSeekSignIn: (() => void) | undefined
  readonly deepSeekAccount: { readonly view: unknown; readonly details?: AccountSnapshot['details']; readonly failed: boolean; readonly revision?: number } | undefined
  readonly deepSeekAccountOperations: {
    readonly hasRunningTasks: () => Promise<boolean>
    readonly signOut: () => Promise<void>
  } | undefined
}) {
  const [settingsSectionId, setSettingsSectionId] = useState<string>()
  const [accountPageId, setAccountPageId] = useState<string>()
  const openSettings = (sectionId?: string): void => {
    openNativeSettings?.(sectionId)
    if (sectionId === 'account') {
      setSettingsSectionId(undefined)
      setAccountPageId('account')
    } else {
      setAccountPageId(undefined)
      setSettingsSectionId(sectionId ?? 'general')
    }
  }
  const t = makeT(dict)
  const useWorkspaces = ((selector: (s: WorkspaceSnapshot) => unknown) => selector(workspaces)) as never
  const useSessions = ((selector: (s: SessionListState) => unknown) => selector(sessions)) as never
  const InlinePortal = ({ children }: { readonly children: ReactNode }) => <>{children}</>
  const sharedRuntime = {
    useWorkspaceAccess: (() => true) as never,
    useSessionAccess: (() => true) as never,
    useSessionRetainInfo: (() => undefined) as never,
    usePanelInfo: ((selector: (info: { activePanelId: null }) => unknown) => selector({ activePanelId: null })) as never,
    useDocumentPortal: (() => InlinePortal) as never,
    useDocumentViewport: (() => ({ width: 1440, height: 900 })) as never,
    useSessionStatus: ((selector: (statuses: ReadonlyMap<string, { running: boolean }>) => unknown) => selector(sessionStatuses)) as never,
  }

  useEffect(() => {
    void store.bootstrap()
    return () => { store.dispose() }
  }, [store])

  const useSectionScroller = (() => ({ bindScrollerRef: () => {} })) as never

  return (
    <div>
      <GiteeBrandMark size={24} />
      <GiteeBrandName store={store} t={t} />
      {showAccountLauncher ? (
        <GiteeAccountSettingsLauncher
          wide={true}
          settingsOpen={settingsSectionId !== undefined || accountPageId !== undefined}
          settingsShortcut={{ keys: ['⌘', ','], aria: 'Meta+Comma' }}
          openSettings={openSettings}
          openOnboarding={() => {}}
          store={store}
          t={t}
        />
      ) : null}
      {settingsSectionId === 'gitee-account' ? (
        <div role="region" aria-label="Gitee 设置页容器">
          <GiteeAccountSettingsSection close={() => { setSettingsSectionId(undefined) }} store={store} t={t} />
        </div>
      ) : settingsSectionId === 'models' ? (
        <div role="region" aria-label="模型">原生设置项：models</div>
      ) : null}
      {accountPageId === 'account' ? (
        <div role="region" aria-label="DeepSeek 账号与余额页">
          <GiteeDeepSeekAccountSection t={t} useDeepSeekAccountPanel={selector => selector({
            view: deepSeekAccount?.view as AccountSnapshot['view'],
            details: deepSeekAccount?.details,
            failed: deepSeekAccount?.failed ?? false,
            revision: deepSeekAccount?.revision ?? 0,
          }) as never}
            refreshDeepSeekAccount={async () => {}}
            openDeepSeekSignIn={openDeepSeekSignIn ?? (() => {})}
            deepSeekAccount={deepSeekAccountOperations ?? { hasRunningTasks: async () => false, signOut: async () => {} }} />
        </div>
      ) : null}
      {showAccountLauncher ? <button type="button" onClick={() => { store.openSettings('models') }}>打开原生模型设置</button> : null}
      {showAccountLauncher ? <button type="button" onClick={() => { openSettings('account') }}>打开账号与余额</button> : null}
      <GiteeSidebar
        store={store}
        bridge={bridge}
        t={t}
        wide={true}
        expandSidebar={() => {}}
        useSectionScroller={useSectionScroller}
        useWorkspaces={useWorkspaces}
        useSessions={useSessions}
        {...sharedRuntime}
      />
      <WorkbenchPage
        store={store}
        bridge={bridge}
        t={t}
        useWorkspaces={useWorkspaces}
        useSessions={useSessions}
        {...sharedRuntime}
        renderFactorySlot={((renderFactorySlot ?? (() => null)) as never)}
      />
      <GiteeRepositoriesPage store={store} bridge={bridge} t={t} />
      <GiteeKnowledgePage t={t} />
    </div>
  )
}

/** 按用例创建工作台，返回状态和视图供交互断言使用。 */
export function renderWorkbenchFrame(
  bridge: WorkbenchBridge,
  options: {
    workspaces?: WorkspaceSnapshot
    sessions?: SessionListState
    sessionStatuses?: ReadonlyMap<string, { readonly running: boolean }>
    dict?: Record<WorkbenchLocaleKey, string>
    renderFactorySlot?: (name: string, props: Record<string, unknown>) => unknown
    showAccountLauncher?: boolean
    openNativeSettings?: (sectionId?: string) => void
    openDeepSeekSignIn?: () => void
    deepSeekAccount?: { readonly view: unknown; readonly details?: AccountSnapshot['details']; readonly failed: boolean; readonly revision?: number }
    deepSeekAccountOperations?: {
      readonly hasRunningTasks: () => Promise<boolean>
      readonly signOut: () => Promise<void>
    }
  } = {},
) {
  const store = createWorkbenchStore(bridge)
  const view = render(
    <HarnessFrame
      store={store}
      bridge={bridge}
      workspaces={options.workspaces ?? emptyWorkspaces}
      sessions={options.sessions ?? emptySessions}
      sessionStatuses={options.sessionStatuses ?? new Map()}
      dict={options.dict}
      renderFactorySlot={options.renderFactorySlot}
      showAccountLauncher={options.showAccountLauncher}
      openNativeSettings={options.openNativeSettings}
      openDeepSeekSignIn={options.openDeepSeekSignIn}
      deepSeekAccount={options.deepSeekAccount}
      deepSeekAccountOperations={options.deepSeekAccountOperations}
    />,
  )
  return { store, ...view }
}
