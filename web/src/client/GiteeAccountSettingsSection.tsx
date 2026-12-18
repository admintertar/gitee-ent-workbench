/** Gitee account and enterprise token settings registered in DSH's native settings panel. */
import { useCallback, useEffect, useState } from 'react'
import { Button, IconUserOutlineMedium, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SettingsLauncherOwnerProps } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { WorkbenchSlotInjected } from './WorkbenchSlotInjected.ts'
import { GiteeAccountLauncher } from './GiteeAccountLauncher.tsx'
import { GiteeIcon } from './GiteeIcon.tsx'
import type { NS } from './locales.ts'
import type { WorkbenchUser } from './types.ts'
import { useWorkbenchSnapshot } from './workbenchStore.ts'
import css from './GiteeAccountSettingsSection.module.css'

export type GiteeAccountSettingsSectionProps =
  & PropsRuntime<'settings.section'>
  & PropsLocale<typeof NS>
  & InjectFace<WorkbenchSlotInjected>

export type GiteeSettingsLauncherProps =
  & SettingsLauncherOwnerProps
  & PropsLocale<typeof NS>
  & InjectFace<WorkbenchSlotInjected>

const GITEE_SSH_KEYS_URL = 'https://gitee.com/profile/sshkeys'

export function GiteeAccountSettingsLauncher({
  wide,
  settingsOpen,
  settingsShortcut,
  store,
  t,
  openSettings,
}: GiteeSettingsLauncherProps) {
  /** Defer access to the current shell action because renders may outlive this launcher declaration. */
  const openGiteeSettings = useCallback((sectionId?: string) => { openSettings(sectionId) }, [openSettings])

  useEffect(() => {
    store.setSettingsOpener(openGiteeSettings)
    return () => { store.setSettingsOpener(undefined) }
  }, [openGiteeSettings, store])

  return (
    <GiteeAccountLauncher
      store={store}
      t={t}
      wide={wide}
      settingsOpen={settingsOpen}
      settingsShortcut={settingsShortcut}
      openSettings={openGiteeSettings}
    />
  )
}

export function GiteeAccountSettingsSection({ store, t, useDeepSeekAccount, account, openSettings }: GiteeAccountSettingsSectionProps) {
  const snap = useWorkbenchSnapshot(store)
  const deepSeekAccount = useDeepSeekAccount(value => value)
  const [deepSeekError, setDeepSeekError] = useState(false)
  const [checkingDeepSeekTasks, setCheckingDeepSeekTasks] = useState(false)
  const [deepSeekSignOutImpact, setDeepSeekSignOutImpact] = useState<boolean | 'unknown'>()
  const [deepSeekSignOutBusy, setDeepSeekSignOutBusy] = useState(false)
  const [token, setToken] = useState('')
  const busy = snap.busyAction === 'save-mcp' || snap.busyAction === 'delete-mcp'
  const displayName = snap.user?.name?.trim() || snap.user?.login || t('accountGuest')

  const saveToken = async () => {
    try {
      if (await store.saveMcpToken(token)) setToken('')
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

  const deepSeekSignedIn = deepSeekAccount.view?.status === 'credential-stored' && !deepSeekAccount.failed
  const openDeepSeekSettings = useCallback((): void => { openSettings('account') }, [openSettings])
  const requestDeepSeekSignOut = useCallback(async (): Promise<void> => {
    setCheckingDeepSeekTasks(true)
    try { setDeepSeekSignOutImpact(await account.hasRunningTasks()) }
    catch { setDeepSeekSignOutImpact('unknown') }
    finally { setCheckingDeepSeekTasks(false) }
  }, [account])
  const confirmDeepSeekSignOut = useCallback(async (): Promise<void> => {
    setDeepSeekSignOutBusy(true)
    setDeepSeekError(false)
    try {
      await account.signOut()
      setDeepSeekSignOutImpact(undefined)
    } catch { setDeepSeekError(true) }
    finally { setDeepSeekSignOutBusy(false) }
  }, [account])
  const dismissDeepSeekSignOut = useCallback((): void => {
    if (!deepSeekSignOutBusy) setDeepSeekSignOutImpact(undefined)
  }, [deepSeekSignOutBusy])

  return (
    <section className={css.account} aria-label={t('giteeAccountSettingsTitle')}>
      <h2 className={css.title}>{t('giteeAccountSettingsTitle')}</h2>
      {snap.user ? <AccountProfile user={snap.user} displayName={displayName} t={t} /> : (
        <div className={css.empty}>{t('giteeAccountDisconnected')}</div>
      )}

      <section className={css.token} aria-label={t('deepSeekAccountTitle')}>
        <div className={css.tokenHeading}>
          <h3>{t('deepSeekAccountTitle')}</h3>
          <span data-configured={deepSeekSignedIn}>
            {deepSeekAccount.failed ? t('deepSeekAccountUnavailable') : deepSeekAccount.view === undefined
              ? t('deepSeekAccountLoading') : deepSeekSignedIn ? t('deepSeekAccountSignedIn') : t('deepSeekAccountSignedOut')}
          </span>
        </div>
        <p>{t('deepSeekAccountDescription')}</p>
        {deepSeekError ? <div className={css.error} role="alert">{t('deepSeekSignOutFailed')}</div> : null}
        <div className={css.tokenActions}>
          <Button variant="outline" disabled={deepSeekAccount.failed || deepSeekAccount.view === undefined}
            onClick={openDeepSeekSettings}>
            {t('deepSeekAccountOpen')}
          </Button>
          {deepSeekSignedIn ? <Button variant="outline" disabled={checkingDeepSeekTasks || deepSeekSignOutBusy}
            onClick={requestDeepSeekSignOut}>{t('deepSeekSignOut')}</Button> : null}
        </div>
      </section>
      {deepSeekSignOutImpact !== undefined ? (
        <Modal
          open
          title={t('deepSeekSignOutConfirmTitle')}
          closeLabel={t('cancel')}
          tone="warning"
          description={t(deepSeekSignOutImpact === 'unknown'
            ? 'deepSeekSignOutUnknown' : deepSeekSignOutImpact ? 'deepSeekSignOutRunning' : 'deepSeekSignOutDescription')}
          onClose={dismissDeepSeekSignOut}
          footer={
            <>
              <Button variant="outline" disabled={deepSeekSignOutBusy} onClick={dismissDeepSeekSignOut}>
                {t('cancel')}
              </Button>
              <Button variant="primary" disabled={deepSeekSignOutBusy}
                onClick={() => { void confirmDeepSeekSignOut() }}>
                {t('deepSeekSignOut')}
              </Button>
            </>
          }
        />
      ) : null}

      <section className={css.token} aria-label={t('mcpTitle')}>
        <div className={css.tokenHeading}>
          <h3>{t('mcpTitle')}</h3>
          <span data-configured={snap.mcpTokenConfigured}>
            {snap.mcpTokenConfigured ? t('mcpConfiguredBadge') : t('mcpMissingBadge')}
          </span>
        </div>
        <p>{t('mcpDesc')}</p>
        {snap.error ? <div className={css.error} role="alert">{snap.error.message}</div> : null}
        <div className={css.tokenForm}>
          <Input type="password" value={token} onChange={event => { setToken(event.target.value) }}
            placeholder={t('mcpInputPlaceholder')} autoComplete="new-password" spellCheck={false} />
          <div className={css.tokenActions}>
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

      <section className={css.token} aria-label={t('gitSshKeyTitle')}>
        <div className={css.tokenHeading}>
          <h3>{t('gitSshKeyTitle')}</h3>
        </div>
        <p>{t('gitSshKeyDesc')}</p>
        <a className={css.link} href={GITEE_SSH_KEYS_URL} target="_blank" rel="noopener noreferrer">
          {t('gitSshKeyLink')}
        </a>
      </section>
    </section>
  )
}

/** Render the Gitee settings mark at the native section-navigation size. */
export function GiteeSettingsIcon({ size }: PropsRuntime<'settings.section.icon'>) {
  return <GiteeIcon size={size} />
}

function AccountProfile({ user, displayName, t }: {
  readonly user: WorkbenchUser
  readonly displayName: string
  readonly t: PropsLocale<typeof NS>['t']
}) {
  return (
    <div className={css.profile}>
      <span className={css.avatar}>
        {user.avatarUrl ? <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" /> : <IconUserOutlineMedium size={20} />}
      </span>
      <span className={css.identity}>
        <strong>{displayName}</strong>
        <span>@{user.login}</span>
      </span>
      <span className={css.status}>{t('giteeAccountConnected')}</span>
      <span className={css.userId}>{`${t('giteeAccountId')} · ${user.id}`}</span>
    </div>
  )
}
