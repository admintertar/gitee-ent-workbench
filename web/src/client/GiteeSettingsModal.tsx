/** Settings modal cloning DSH SettingsPanel chrome and mounting DSH `settings.section.view` pages. */
import { useCallback, useId, useRef, useState, useSyncExternalStore } from 'react'
import {
  Button,
  IconAgentPresetOutlineMedium,
  IconArchiveOutlineMedium,
  IconCloseOutlineRegular,
  IconDataOutlineMedium,
  IconPersonalizationOutlineMedium,
  IconRemoteConnectionOutlineMedium,
  IconSettingsOutlineMedium,
  IconUserOutlineMedium,
  Input,
  useModalLayer,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { WorkbenchSlotInjected } from './GiteeSidebar.tsx'
import { cx } from './cx.ts'
import type { NS } from './locales.ts'
import type { WorkbenchUser } from './types.ts'
import { useWorkbenchSnapshot } from './workbenchStore.ts'
import type { WorkbenchStore } from './workbenchStore.ts'
import css from './GiteeSettingsModal.module.css'

export interface SettingsSectionRow {
  readonly id: string
  readonly order: number
  readonly label: string
}

export interface SettingsSectionsSource {
  getSnapshot: () => readonly SettingsSectionRow[]
  subscribe: (listener: () => void) => () => void
}

export type GiteeSettingsModalProps =
  & PropsRuntime<'shell.overlay'>
  & PropsRenderFactories
  & PropsLocale<typeof NS>
  & InjectFace<WorkbenchSlotInjected>

function navIcon(id: string) {
  if (id === 'account') return <IconUserOutlineMedium size={16} />
  if (id === 'models') return <IconDataOutlineMedium size={16} />
  if (id === 'agent-presets') return <IconAgentPresetOutlineMedium size={16} />
  if (id === 'plugins') return <IconPersonalizationOutlineMedium size={16} />
  if (id === 'archived-sessions') return <IconArchiveOutlineMedium size={16} />
  if (id === 'remote-connection') return <IconRemoteConnectionOutlineMedium size={16} />
  return <IconSettingsOutlineMedium size={16} />
}

function GiteeAccountSection({
  user,
  store,
  t,
}: {
  readonly user: WorkbenchUser | null
  readonly store: WorkbenchStore
  readonly t: PropsLocale<typeof NS>['t']
}) {
  const snap = useWorkbenchSnapshot(store)
  const [token, setToken] = useState('')
  const displayName = user?.name?.trim() || user?.login || t('accountGuest')
  const avatarUrl = user?.avatarUrl
  const busy = snap.busyAction === 'save-mcp' || snap.busyAction === 'delete-mcp'

  const saveToken = async () => {
    try {
      if (await store.saveMcpToken(token, { modal: true })) setToken('')
    } catch {
      // The store publishes the localized request failure for this settings view.
    }
  }

  const deleteToken = async () => {
    try {
      await store.deleteMcpToken()
    } catch {
      // The store publishes the localized request failure for this settings view.
    }
  }

  return (
    <section className={css.giteeAccount} aria-label={t('giteeAccountSettingsTitle')}>
      <h2 className={css.giteeAccountTitle}>{t('giteeAccountSettingsTitle')}</h2>
      {user ? (
        <>
          <div className={css.giteeAccountProfile}>
            <span className={css.giteeAccountAvatar}>
              {avatarUrl ? <img src={avatarUrl} alt="" referrerPolicy="no-referrer" /> : <IconUserOutlineMedium size={20} />}
            </span>
            <span className={css.giteeAccountIdentity}>
              <strong>{displayName}</strong>
              <span>@{user.login}</span>
            </span>
            <span className={css.giteeAccountStatus}>{t('giteeAccountConnected')}</span>
          </div>
          <dl className={css.giteeAccountDetails}>
            <div><dt>{t('giteeAccountId')}</dt><dd>{user.id}</dd></div>
          </dl>
        </>
      ) : (
        <div className={css.giteeAccountEmpty}>{t('giteeAccountDisconnected')}</div>
      )}
      <section className={css.giteeToken} aria-label={t('mcpTitle')}>
        <div className={css.giteeTokenHeading}>
          <h3>{t('mcpTitle')}</h3>
          <span data-configured={snap.mcpTokenConfigured}>
            {snap.mcpTokenConfigured ? t('mcpConfiguredBadge') : t('mcpMissingBadge')}
          </span>
        </div>
        <p>{t('mcpDesc')}</p>
        {snap.error ? <div className={css.giteeTokenError} role="alert">{snap.error.message}</div> : null}
        <div className={css.giteeTokenForm}>
          <Input
            type="password"
            value={token}
            onChange={event => { setToken(event.target.value) }}
            placeholder={t('mcpInputPlaceholder')}
            autoComplete="new-password"
            spellCheck={false}
          />
          <div className={css.giteeTokenActions}>
            {snap.mcpTokenConfigured ? (
              <Button variant="ghost" disabled={busy} onClick={() => { void deleteToken() }}>
                {t('mcpDeleteAction')}
              </Button>
            ) : null}
            <Button variant="primary" disabled={busy || !token.trim()} onClick={() => { void saveToken() }}>
              {busy && snap.busyAction === 'save-mcp' ? t('mcpSaving') : t('mcpSaveAction')}
            </Button>
          </div>
        </div>
      </section>
    </section>
  )
}

const EMPTY_SECTIONS: readonly SettingsSectionRow[] = []

function SettingsDialogBody({
  rows,
  activeId,
  onSelect,
  onClose,
  account,
  renderFactorySlot,
  t,
}: {
  readonly rows: readonly SettingsSectionRow[]
  readonly activeId: string | undefined
  readonly onSelect: (id: string) => void
  readonly onClose: () => void
  readonly account: {
    readonly user: WorkbenchUser | null
    readonly store: WorkbenchStore
  }
  readonly renderFactorySlot: PropsRenderFactories['renderFactorySlot']
  readonly t: PropsLocale<typeof NS>['t']
}) {
  const displayRows = rows
    .filter(row => row.id !== 'plugins' && row.id !== 'remote-connection' && row.id !== 'market')
    .map(row => row.id === 'account' ? { ...row, label: t('giteeAccountSettingsTitle') } : row)
  const active = displayRows.find(row => row.id === activeId)?.id ?? displayRows[0]?.id
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  useModalLayer(panelRef, true, onClose)

  return (
    <div className={css.overlay} role="presentation">
      <div className={css.mask} aria-hidden="true" onClick={onClose} />
      <div
        ref={panelRef}
        tabIndex={-1}
        data-shortcut-modal="settings"
        className={css.panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className={css.navTitle} id={titleId} tabIndex={-1} data-modal-autofocus={active === undefined ? '' : undefined}>
          {t('accountSettings')}
        </div>
        <nav className={css.nav}>
          <div className={css.navList}>
            {displayRows.map(row => (
              <button
                key={row.id}
                type="button"
                className={cx(css.navCell, row.id === active && css.active)}
                aria-current={row.id === active ? 'true' : undefined}
                data-modal-autofocus={row.id === active ? '' : undefined}
                onFocus={(event) => { event.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }) }}
                onClick={() => { onSelect(row.id) }}
              >
                <span className={css.navIcon} aria-hidden="true">{navIcon(row.id)}</span>
                <span className={css.navLabel}>{row.label}</span>
              </button>
            ))}
          </div>
        </nav>
        <div className={css.header}>
          <button type="button" className={css.close} onClick={onClose}>
            <IconCloseOutlineRegular size={14} />
            <span className={css.hiddenLabel}>{t('cancel')}</span>
          </button>
        </div>
        <div className={css.options}>
          {active === 'account'
            ? <GiteeAccountSection user={account.user} store={account.store} t={t} />
            : active !== undefined
            ? renderFactorySlot('settings.section.view', { id: active, close: onClose }, {
              fallback: <div className={css.emptyOptions}>{t('accountSettings')}</div>,
            })
            : <div className={css.emptyOptions}>{t('accountSettings')}</div>}
        </div>
      </div>
    </div>
  )
}

export function GiteeSettingsModal({
  store,
  bridge,
  t,
  useDocumentPortal,
  renderFactorySlot,
}: GiteeSettingsModalProps) {
  const snap = useWorkbenchSnapshot(store)
  const Portal = useDocumentPortal()
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined)

  const subscribe = useCallback(
    (listener: () => void) => bridge.settingsSections?.subscribe(listener) ?? (() => {}),
    [bridge.settingsSections],
  )
  const getSnapshot = useCallback(
    () => bridge.settingsSections?.getSnapshot() ?? EMPTY_SECTIONS,
    [bridge.settingsSections],
  )
  const rows = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const handleClose = useCallback(() => {
    setSelectedId(undefined)
    store.setSettingsModalOpen(false)
  }, [store])

  if (!snap.settingsModalOpen) return null

  return (
    <Portal>
      <SettingsDialogBody
        rows={rows}
        activeId={selectedId}
        onSelect={setSelectedId}
        onClose={handleClose}
        account={{ user: snap.user, store }}
        renderFactorySlot={renderFactorySlot}
        t={t}
      />
    </Portal>
  )
}
