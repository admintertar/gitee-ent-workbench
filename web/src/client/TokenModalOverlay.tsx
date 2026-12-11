/** Global MCP token management modal mounted into `shell.overlay`. */
import { useState, type FormEvent } from 'react'
import { Button, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WorkbenchSlotInjected } from './GiteeSidebar.tsx'
import type { NS } from './locales.ts'
import { useWorkbenchSnapshot } from './workbenchStore.ts'
import css from './SetupViews.module.css'

export type TokenModalOverlayProps = PropsLocale<typeof NS> & InjectFace<WorkbenchSlotInjected>

export function TokenModalOverlay({ store, t }: TokenModalOverlayProps) {
  const snap = useWorkbenchSnapshot(store)
  const [modalToken, setModalToken] = useState('')

  if (!snap.tokenModalOpen) return null

  const handleSave = (event: FormEvent) => {
    event.preventDefault()
    const next = modalToken
    setModalToken('')
    void store.saveMcpToken(next, { modal: true })
  }

  return (
    <Modal
      open={snap.tokenModalOpen}
      onClose={() => { store.setTokenModalOpen(false) }}
      title={t('mcpTitle')}
      description={t('mcpDesc')}
      closeLabel={t('cancel')}
      footer={(
        <div className={css.modalFooter}>
          <Button
            variant="ghost"
            size="sm"
            disabled={!snap.mcpTokenConfigured || snap.busyAction === 'delete-mcp'}
            onClick={() => { void store.deleteMcpToken() }}
          >
            {t('mcpDeleteAction')}
          </Button>
          <div className={css.modalRightActions}>
            <Button variant="ghost" size="sm" onClick={() => { store.setTokenModalOpen(false) }}>
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={snap.busyAction === 'save-mcp' || !modalToken.trim()}
              onClick={() => {
                const next = modalToken
                setModalToken('')
                void store.saveMcpToken(next, { modal: true })
              }}
            >
              {snap.busyAction === 'save-mcp' ? t('mcpSaving') : t('mcpSaveAction')}
            </Button>
          </div>
        </div>
      )}
    >
      <form className={css.modalBody} onSubmit={handleSave}>
        <Input
          type="password"
          value={modalToken}
          onChange={event => { setModalToken(event.target.value) }}
          placeholder={t('mcpInputPlaceholder')}
          autoComplete="new-password"
          spellCheck={false}
        />
      </form>
    </Modal>
  )
}
