/** Shared Gitee workbench services injected into native DSH slots. */
import type { WorkbenchBridge, WorkbenchStore } from './workbenchStore.ts'
import type { AccountDetails, AccountView } from '@deepseek-ai/dsh-deepseek-account/types'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'

export interface DeepSeekAccountSettingsSnapshot {
  readonly view: AccountView | undefined
  readonly details: Partial<AccountDetails> | undefined
  readonly failed: boolean
}

export interface WorkbenchSlotInjected {
  readonly store: WorkbenchStore
  readonly bridge: WorkbenchBridge
  readonly openSettings: (sectionId?: string) => void
  readonly hooks: {
    readonly deepSeekAccountPanel: HostObservable<DeepSeekAccountSettingsSnapshot>
  }
  readonly refreshDeepSeekAccount: () => Promise<void>
  readonly openDeepSeekSignIn: () => void
  readonly deepSeekAccount: {
    readonly hasRunningTasks: () => Promise<boolean>
    readonly signOut: () => Promise<void>
  }
}
