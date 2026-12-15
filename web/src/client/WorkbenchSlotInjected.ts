/** Shared Gitee workbench services injected into native DSH slots. */
import type { WorkbenchBridge, WorkbenchStore } from './workbenchStore.ts'

export interface WorkbenchSlotInjected {
  readonly store: WorkbenchStore
  readonly bridge: WorkbenchBridge
}
