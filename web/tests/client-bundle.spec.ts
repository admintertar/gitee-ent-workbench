import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createClientRuntime } from './fixtures/clientRuntime.ts'

describe('gitee-ent-workbench / client bundle', () => {
  it('loads sidebar-slot lazy-CJS bundle via __ModuleLoader__', async () => {
    const bundlePath = resolve(import.meta.dirname, '../lib/client.js')
    const bundleCode = readFileSync(bundlePath, 'utf8')
    const registered: Array<{ id: string; factory: (req: (id: string) => unknown) => unknown; meta?: () => unknown }> = []

    const runner = new Function('window', bundleCode) as (win: unknown) => void
    runner({
      __ModuleLoader__: {
        load(entry: { id: string; factory: (req: (id: string) => unknown) => unknown; meta?: () => unknown }) {
          registered.push(entry)
        },
      },
    })

    expect(registered).toHaveLength(1)
    expect(registered[0]!.id).toBe('gitee-ent-workbench')
    const meta = registered[0]!.meta?.() as { stylesheets?: Record<string, { text: () => string }> } | undefined
    expect(Object.keys(meta?.stylesheets ?? {})).toEqual(
      expect.arrayContaining([
        'src/client/features/setup/SetupViews.module.css',
        'src/client/features/work-items/GiteeWorkItemsPage.module.css',
        'src/client/features/work-items/WorkItemSessionMarker.module.css',
        'src/client/features/account/GiteeAccountLauncher.module.css',
        'src/client/features/account/GiteeAccountSettingsSection.module.css',
        'src/client/features/deepseek-account/GiteeDeepSeekAccountSection.module.css',
        'src/client/features/deepseek-account/GiteeDeepSeekPlatformPage.module.css',
      ]),
    )

    const mod = registered[0]!.factory((specifier: string) => {
      if (specifier === 'react' || specifier === 'react/jsx-runtime' || specifier === '@deepseek-ai/dsh-client-ui-primitives/client') {
        return {}
      }
      throw new Error(`Unexpected external require: ${specifier}`)
    }) as { PANEL_ID: string; inject: string[]; apply: (ctx: unknown) => void }

    expect(mod.PANEL_ID).toBe('gitee-workbench')
    expect(mod.inject).toEqual([
      'slots', 'locale', 'layout', 'workspaces', 'uiWorkspace', 'sessions', 'uiSession.sessionStatus', 'contextMenus',
      'remote', 'remote.account', 'accountUi', 'remoteAccess',
    ])

    const runtime = createClientRuntime()
    const { declareSlot, registerSpecs, registeredEntries, mainEntries, livePanelEntryIds, trailingPanelEntryIds } = runtime
    mod.apply(runtime.context)

    await vi.waitFor(() => { expect(runtime.workbenchStore?.getSnapshot().phase).toBe('enterprises') })
    const { workbenchStore } = runtime
    expect([...mainEntries].map(entry => entry.spec.key)).toEqual([])
    expect([...livePanelEntryIds]).toEqual([])
    declareSlot('main')
    await vi.waitFor(() => { expect([...registeredEntries].some(entry => entry.spec.key === 'gitee-workbench')).toBe(true) })
    expect([...livePanelEntryIds]).toEqual([])
    declareSlot('sidebar.panellist')
    await vi.waitFor(() => { expect([...livePanelEntryIds]).toEqual(['gitee-workbench']) })
    expect([...registeredEntries].filter(entry => entry.spec.name === 'sidebar.panellist' && entry.spec.id === 'gitee-workbench')).toHaveLength(1)
    expect(registeredEntries.size).toBeGreaterThan(0)
    expect(registerSpecs.find(spec => spec.name === 'sidebar')).toBeUndefined()
    expect(registerSpecs.find(spec => spec.name === 'rightbar')).toBeUndefined()
    expect([...mainEntries].map(entry => entry.spec.key)).toEqual([
      'gitee-workbench',
    ])
    expect(registerSpecs.find(spec => spec.name === 'sidebar.workspaces')?.priority).toBe(-100)
    declareSlot('sidebar.settings')
    await vi.waitFor(() => { expect(registerSpecs.some(spec => spec.name === 'settings.launcher')).toBe(true) })
    declareSlot('sidebar.session.row.trailing')
    await vi.waitFor(() => { expect(workbenchStore).toBeDefined() })
    expect(registerSpecs.find(spec => spec.name === 'settings.launcher')?.priority).toBe(-100)
    expect(registerSpecs.filter(spec => spec.name === 'settings.section').map(spec => ({
      id: spec.id,
      order: spec.order,
      priority: spec.priority,
      label: typeof spec.label === 'function' ? spec.label() : spec.label,
    }))).toEqual([
      { id: 'account', order: -10, priority: -1, label: 'deepSeekAccountNav' },
      { id: 'gitee-account', order: -20, priority: undefined, label: 'giteeAccountSettingsTitle' },
    ])
    expect(registerSpecs.filter(spec => spec.name === 'settings.section.icon').map(spec => spec.id)).toEqual(['account', 'gitee-account'])
    expect(registerSpecs.filter(spec => spec.name === 'shell.overlay').map(spec => spec.id)).toEqual(['gitee-deepseek-platform-page'])

    await workbenchStore!.chooseEnterprise({ id: 11, name: 'Acme Corp' })
    expect(workbenchStore!.getSnapshot().phase).toBe('mcp-token')
    await workbenchStore!.saveMcpToken('local-test-token')
    await vi.waitFor(() => { expect(workbenchStore!.getSnapshot().phase).toBe('programs') })
    await workbenchStore!.chooseProgram({ id: 22, name: 'Unified Platform', raw: {} })
    expect(workbenchStore!.getSnapshot().phase).toBe('bind-directory')
    await workbenchStore!.bindDirectory('/Users/dev/unified-platform')
    await vi.waitFor(() => {
      expect(workbenchStore!.getSnapshot().phase).toBe('workbench')
    })
    await vi.waitFor(() => {
      expect([...mainEntries].map(entry => entry.spec.key)).toEqual([
        'gitee-workbench', 'gitee-repositories', 'gitee-knowledge', 'gitee-requirements', 'gitee-tasks', 'gitee-bugs',
      ])
    })
    await vi.waitFor(() => {
      expect([...livePanelEntryIds]).toEqual(['gitee-workbench', 'gitee-repositories', 'gitee-knowledge', 'gitee-requirements', 'gitee-tasks', 'gitee-bugs'])
    })
    expect([...registeredEntries].some(entry => entry.spec.name === 'sidebar.panellist.trailing')).toBe(false)
    declareSlot('sidebar.panellist.trailing')
    await vi.waitFor(() => {
      expect([...registeredEntries].filter(entry => entry.spec.name === 'sidebar.panellist.trailing')).toHaveLength(4)
    })
    await workbenchStore!.goToEnterprises()
    await vi.waitFor(() => {
      expect(workbenchStore!.getSnapshot().phase).toBe('enterprises')
      expect([...livePanelEntryIds]).toEqual(['gitee-workbench'])
      expect([...trailingPanelEntryIds]).toEqual([])
    })
    expect([...mainEntries].map(entry => entry.spec.key)).toEqual(['gitee-workbench'])
    expect([...registeredEntries].filter(entry => entry.spec.name === 'sidebar.panellist.trailing')).toHaveLength(0)

    await workbenchStore!.chooseEnterprise({ id: 11, name: 'Acme Corp' })
    await vi.waitFor(() => { expect(workbenchStore!.getSnapshot().phase).toBe('programs') })
    await workbenchStore!.chooseProgram({ id: 22, name: 'Unified Platform', raw: {} })
    await vi.waitFor(() => { expect(workbenchStore!.getSnapshot().phase).toBe('workbench') })
    expect([...livePanelEntryIds]).toEqual(['gitee-workbench', 'gitee-repositories', 'gitee-knowledge', 'gitee-requirements', 'gitee-tasks', 'gitee-bugs'])
    expect([...mainEntries].map(entry => entry.spec.key)).toEqual([
      'gitee-workbench', 'gitee-repositories', 'gitee-knowledge', 'gitee-requirements', 'gitee-tasks', 'gitee-bugs',
    ])

    await workbenchStore!.logout()
    await vi.waitFor(() => {
      expect(workbenchStore!.getSnapshot().phase).toBe('oauth')
      expect([...livePanelEntryIds]).toEqual(['gitee-workbench'])
      expect([...registeredEntries].some(entry => entry.spec.name === 'sidebar.panellist.trailing')).toBe(false)
    })
  })
})
