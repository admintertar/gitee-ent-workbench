/** Small occupants for DSH's native brand, account, and footer slots. */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { useMemo } from 'react'
import type { NS } from '../../locales.ts'
import { GiteeIcon } from '../../component/GiteeIcon.tsx'
import type { WorkbenchStore } from '../../workbenchStore.ts'
import { useWorkbenchSnapshot } from '../../workbenchStore.ts'

export function GiteeBrandMark({ size }: PropsRuntime<'sidebar.brand.mark'>) {
  return <GiteeIcon size={size} />
}

export function GiteeBrandName({ t, store }: PropsLocale<typeof NS> & { readonly store: WorkbenchStore }) {
  const snap = useWorkbenchSnapshot(store)
  const projectName = snap.activeProject?.program.name
  const context = useMemo(() => projectName ? ` · ${projectName}` : '', [projectName])
  return <span>{`${t('panel')}${context}`}</span>
}
