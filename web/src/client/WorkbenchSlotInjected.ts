/** Shared Gitee workbench services injected into native DSH slots. */
import type { WorkbenchBridge, WorkbenchStore } from './workbenchStore.ts'
import type { AccountUiState } from '@deepseek-ai/dsh-client-ui-settings-account/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'

export interface WorkbenchSlotInjected {
  readonly store: WorkbenchStore
  readonly bridge: WorkbenchBridge
  readonly openSettings: (sectionId?: string) => void
  readonly hooks: {
    readonly deepSeekAccount: HostObservable<AccountUiState>
  }
  readonly account: {
    readonly hasRunningTasks: () => Promise<boolean>
    readonly signOut: () => Promise<void>
  }
}
