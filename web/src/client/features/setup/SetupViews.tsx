/** Route each setup phase to its own feature view while preserving the existing entry point. */
import { useEffect, useRef, useState } from 'react'
import type { PropsRenderFactories, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from '../../locales.ts'
import type { WorkbenchStore } from '../../workbenchStore.ts'
import { useWorkbenchSnapshot } from '../../workbenchStore.ts'
import { DirectorySetupView } from './DirectorySetupView.tsx'
import { EnterpriseSetupView } from './EnterpriseSetupView.tsx'
import { McpTokenSetupView } from './McpTokenSetupView.tsx'
import { OAuthSetupView } from './OAuthSetupView.tsx'
import { ProgramSetupView } from './ProgramSetupView.tsx'
import { RecoveryViews } from './RecoveryViews.tsx'
import type { OAuthFormState, McpTokenFormState } from './setupShared.tsx'

export interface SetupViewsProps {
  readonly store: WorkbenchStore
  readonly t: TranslateNS<typeof NS>
  readonly renderFactorySlot: PropsRenderFactories['renderFactorySlot']
}

export function SetupViews({ store, t, renderFactorySlot }: SetupViewsProps) {
  const snapshot = useWorkbenchSnapshot(store)
  const { phase } = snapshot
  // Setup step views unmount as the user moves between phases, so keep unsaved directory input here.
  const initialBindingKey = snapshot.selectedEnterprise?.id !== undefined && snapshot.pendingProgram?.id !== undefined
    ? snapshot.selectedEnterprise.id + ':' + snapshot.pendingProgram.id
    : undefined
  const manualPathBindingKey = useRef(initialBindingKey)
  const [clientId, setClientId] = useState(snapshot.oauthClientIdHint ?? '')
  const [clientIdDirty, setClientIdDirty] = useState(false)
  const [clientSecret, setClientSecret] = useState('')
  const [mcpToken, setMcpToken] = useState('')
  const oauthForm: OAuthFormState = { clientId, setClientId, clientIdDirty, setClientIdDirty, clientSecret, setClientSecret }
  const mcpForm: McpTokenFormState = { mcpToken, setMcpToken }
  const [manualPath, setManualPath] = useState(() => {
    const enterpriseId = snapshot.selectedEnterprise?.id
    const programId = snapshot.pendingProgram?.id
    if (enterpriseId !== undefined && programId !== undefined) {
      return snapshot.persisted.bindings[enterpriseId + ':' + programId]?.localRootPath ?? ''
    }
    return ''
  })

  useEffect(() => {
    if (phase !== 'bind-directory') return
    const enterpriseId = snapshot.selectedEnterprise?.id
    const programId = snapshot.pendingProgram?.id
    if (enterpriseId === undefined || programId === undefined) return
    const bindingKey = enterpriseId + ':' + programId
    const existing = snapshot.persisted.bindings[bindingKey]?.localRootPath ?? ''
    if (manualPathBindingKey.current !== bindingKey) {
      manualPathBindingKey.current = bindingKey
      setManualPath(existing)
    } else if (existing) {
      setManualPath(existing)
    }
  }, [phase, snapshot.selectedEnterprise?.id, snapshot.pendingProgram?.id, snapshot.persisted.bindings])

  if (phase === 'oauth') return <OAuthSetupView store={store} t={t} form={oauthForm} />
  if (phase === 'enterprises') return <EnterpriseSetupView store={store} t={t} />
  if (phase === 'mcp-token') return <McpTokenSetupView store={store} t={t} form={mcpForm} />
  if (phase === 'programs') return <ProgramSetupView store={store} t={t} />
  if (phase === 'bind-directory') return <DirectorySetupView store={store} t={t} renderFactorySlot={renderFactorySlot} manualPath={manualPath} setManualPath={setManualPath} />
  return <RecoveryViews store={store} t={t} />
}
