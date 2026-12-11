/** Small occupants for DSH's native brand and sidebar footer slots. */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { useMemo } from 'react'
import type { NS } from './locales.ts'
import { GiteeAccountLauncher } from './GiteeAccountLauncher.tsx'
import { GiteeIcon } from './GiteeIcon.tsx'
import type { WorkbenchStore } from './workbenchStore.ts'
import { useWorkbenchSnapshot } from './workbenchStore.ts'

export function GiteeBrandMark({ size }: PropsRuntime<'sidebar.brand.mark'>) {
  return <GiteeIcon size={size} />
}

export function GiteeBrandName({ t, store }: PropsLocale<typeof NS> & { readonly store: WorkbenchStore }) {
  const snap = useWorkbenchSnapshot(store)
  const projectName = snap.activeProject?.program.name
  const context = useMemo(() => projectName ? ` · ${projectName}` : '', [projectName])
  return <span>{`${t('panel')}${context}`}</span>
}

export function GiteeFooterAction({ wide, store, t }: PropsRuntime<'sidebar.footer.action'> & PropsLocale<typeof NS> & { readonly store: WorkbenchStore }) {
  return <GiteeAccountLauncher store={store} t={t} wide={wide} />
}
