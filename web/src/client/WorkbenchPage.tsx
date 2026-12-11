/** Main slot page component rendering onboarding and setup flows when the center column is owned by Gitee setup. */
import { useEffect } from 'react'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { WorkbenchSlotInjected } from './GiteeSidebar.tsx'
import type { NS } from './locales.ts'
import { SetupViews } from './SetupViews.tsx'
import { useWorkbenchSnapshot } from './workbenchStore.ts'

export type WorkbenchPageProps =
  & PropsRuntime<'main'>
  & PropsRenderFactories
  & PropsLocale<typeof NS>
  & InjectFace<WorkbenchSlotInjected>

export function WorkbenchPage({
  store,
  t,
  renderFactorySlot,
}: WorkbenchPageProps) {
  const snap = useWorkbenchSnapshot(store)

  useEffect(() => {
    store.onMainMounted()
  }, [store])

  if (snap.phase === 'workbench') {
    return null
  }

  return (
    <SetupViews
      store={store}
      t={t}
      renderFactorySlot={renderFactorySlot}
    />
  )
}
