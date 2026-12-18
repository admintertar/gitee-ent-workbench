/** Shared Gitee workbench services injected into native DSH slots. */
import type { WorkbenchBridge, WorkbenchStore } from './workbenchStore.ts'
import type { AccountSnapshot } from '@deepseek-ai/dsh-client-ui-settings-account/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'

export interface DeepSeekAccountSettingsSnapshot {
  readonly view: AccountSnapshot['view']
  readonly details: AccountSnapshot['details']
  readonly failed: boolean
  readonly revision: number
}

export interface DeepSeekPlatformPageSnapshot {
  readonly page: 'usage' | 'top-up' | null
}

export interface WorkbenchSlotInjected {
  readonly store: WorkbenchStore
  readonly bridge: WorkbenchBridge
  readonly openSettings: (sectionId?: string) => void
  readonly hooks: {
    readonly deepSeekAccountPanel: HostObservable<DeepSeekAccountSettingsSnapshot>
    readonly deepSeekPlatformPage: HostObservable<DeepSeekPlatformPageSnapshot>
  }
  readonly refreshDeepSeekAccount: () => Promise<void>
  readonly openDeepSeekSignIn: () => void
  readonly deepSeekAccount: {
    readonly hasRunningTasks: () => Promise<boolean>
    readonly signOut: () => Promise<void>
  }
  readonly openDeepSeekPlatformPage: (page: 'usage' | 'top-up', onClose?: (reason: 'returned' | 'superseded') => void) => (() => void) | undefined
  readonly deepSeekPlatform?: {
    readonly open: (page: 'usage' | 'top-up', bounds: { x: number; y: number; width: number; height: number }) => Promise<void>
    readonly setBounds: (bounds: { x: number; y: number; width: number; height: number }) => Promise<void>
    readonly close: () => Promise<void>
  }
  readonly closeDeepSeekPlatformPage: () => void
}
