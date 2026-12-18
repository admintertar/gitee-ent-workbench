/** Gitee account and enterprise token settings registered in DSH's native settings panel. */
import { useCallback, useEffect, useState } from 'react'
import { Button, IconCopyOutlineRegular, IconUserOutlineMedium, Input, useClipboardCopy } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SettingsLauncherOwnerProps } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { WorkbenchSlotInjected } from '../../WorkbenchSlotInjected.ts'
import { GiteeAccountLauncher } from './GiteeAccountLauncher.tsx'
import { GiteeIcon } from '../../component/GiteeIcon.tsx'
import type { NS } from '../../locales.ts'
import type { WorkbenchUser } from '../../types.ts'
import { useWorkbenchSnapshot } from '../../workbenchStore.ts'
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

export function GiteeAccountSettingsSection({ store, t }: GiteeAccountSettingsSectionProps) {
  const snap = useWorkbenchSnapshot(store)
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

  return (
    <section className={css.account} aria-label={t('giteeAccountSettingsTitle')}>
      <h2 className={css.title}>{t('giteeAccountSettingsTitle')}</h2>
      {snap.user ? <AccountProfile user={snap.user} displayName={displayName} t={t} /> : (
        <div className={css.empty}>{t('giteeAccountDisconnected')}</div>
      )}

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

      <SshKeySettings store={store} t={t} />
    </section>
  )
}

type SshKeyState =
  | { phase: 'loading' | 'missing' | 'generating' | 'error' | 'unsupported' }
  | { phase: 'ready'; publicKey: string }

function SshKeySettings({ store, t }: Pick<GiteeAccountSettingsSectionProps, 'store' | 't'>) {
  const [state, setState] = useState<SshKeyState>({ phase: 'loading' })
  const { copied, onCopy } = useClipboardCopy(state.phase === 'ready' ? state.publicKey : '')

  useEffect(() => {
    if (state.phase !== 'loading' && state.phase !== 'generating') return
    let active = true
    const request = state.phase === 'generating' ? store.generateSshKey() : store.getSshKey()
    void request.then(result => {
      if (!active) return
      if ('supported' in result && result.supported === false) {
        setState({ phase: 'unsupported' })
      } else if (result.configured && result.publicKey) {
        setState({ phase: 'ready', publicKey: result.publicKey })
      } else {
        setState({ phase: result.configured === false ? 'missing' : 'error' })
      }
    }).catch(() => {
      if (active) setState({ phase: 'error' })
    })
    return () => { active = false }
  }, [store, state.phase])

  return (
    <section className={css.token} aria-label={t('gitSshKeyTitle')}>
      <div className={css.tokenHeading}>
        <h3>{t('gitSshKeyTitle')}</h3>
        {state.phase === 'ready' ? <span data-configured="true">{t('gitSshKeyGenerated')}</span> : null}
        {state.phase === 'missing' ? <span>{t('gitSshKeyMissing')}</span> : null}
      </div>
      {state.phase === 'loading' ? <p role="status">{t('gitSshKeyLoading')}</p> : null}
      {state.phase === 'unsupported' ? <p>{t('gitSshKeyUnsupported')}</p> : null}
      {state.phase === 'error' ? (
        <>
          <div className={css.error} role="alert">{t('gitSshKeyError')}</div>
          <Button type="button" variant="outline" onClick={() => { setState({ phase: 'loading' }) }}>
            {t('gitSshKeyRetry')}
          </Button>
        </>
      ) : null}
      {state.phase === 'missing' || state.phase === 'generating' ? (
        <>
          <p>{t('gitSshKeyDesc')}</p>
          <div className={css.tokenActions}>
            <Button type="button" variant="primary" disabled={state.phase === 'generating'}
              onClick={() => { setState({ phase: 'generating' }) }}>
              {state.phase === 'generating' ? t('gitSshKeyGenerating') : t('gitSshKeyGenerate')}
            </Button>
          </div>
        </>
      ) : null}
      {state.phase === 'ready' ? (
        <>
          <p>{t('gitSshKeyGuide')}</p>
          <div className={css.sshKeyValue}>
            <code>{state.publicKey}</code>
            <Button type="button" variant="outline" size="sm" icon={<IconCopyOutlineRegular size={14} />} onClick={onCopy}>
              {copied ? t('gitSshKeyCopied') : t('gitSshKeyCopy')}
            </Button>
          </div>
          <a className={css.link} href={GITEE_SSH_KEYS_URL} target="_blank" rel="noopener noreferrer">
            {t('gitSshKeyLink')}
          </a>
        </>
      ) : null}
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
