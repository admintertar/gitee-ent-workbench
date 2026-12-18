/** Session-scoped observer that binds a work item after DSH's native composer is used. */
import { useEffect } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

export const WORK_ITEM_SESSION_SCOPE_SLOTS = {
  requirement: 'gitee.workitem.session-scope.requirement',
  task: 'gitee.workitem.session-scope.task',
  bug: 'gitee.workitem.session-scope.bug',
} as const

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    'gitee.workitem.session-scope.requirement': { kind: 'single'; scope: 'session'; owner: { readonly onSent: (sessionId: SessionId) => void } }
    'gitee.workitem.session-scope.task': { kind: 'single'; scope: 'session'; owner: { readonly onSent: (sessionId: SessionId) => void } }
    'gitee.workitem.session-scope.bug': { kind: 'single'; scope: 'session'; owner: { readonly onSent: (sessionId: SessionId) => void } }
  }
}

type ScopeSlot = keyof typeof WORK_ITEM_SESSION_SCOPE_SLOTS

export function WorkItemSessionScope({ sessionId, useSession, onSent }: PropsRuntime<typeof WORK_ITEM_SESSION_SCOPE_SLOTS[ScopeSlot]>) {
  const attempted = useSession(session => session.promptAttempted)
  useEffect(() => { if (attempted) onSent(sessionId) }, [attempted, onSent, sessionId])
  return null
}
