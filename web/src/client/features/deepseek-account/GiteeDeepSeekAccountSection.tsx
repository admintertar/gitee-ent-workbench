/** DeepSeek Platform account and balance page rendered by the Gitee plugin. */
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import { Button, IconRightUpOutlineRegular, IconUserOutlineMedium, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WorkbenchSlotInjected } from '../../WorkbenchSlotInjected.ts'
import type { NS } from '../../locales.ts'
import { formatBalance } from '../../formatDeepSeekBalance.ts'
import css from './GiteeDeepSeekAccountSection.module.css'

type Props = PropsRuntime<'settings.section'> & PropsLocale<typeof NS> & InjectFace<WorkbenchSlotInjected>

export function GiteeDeepSeekAccountIcon({ size }: PropsRuntime<'settings.section.icon'>) {
  return <IconUserOutlineMedium size={size} className={css.accountNavIcon} />
}

export function GiteeDeepSeekAccountSection({ t, useDeepSeekAccountPanel, refreshDeepSeekAccount, openDeepSeekSignIn,
  openDeepSeekPlatformPage, deepSeekAccount }: Props) {
  const account = useDeepSeekAccountPanel(value => value)
  const releasePlatformPage = useRef<(() => void) | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string>()
  const [checkingSignOut, setCheckingSignOut] = useState(false)
  const [signOutImpact, setSignOutImpact] = useState<boolean | 'unknown'>()
  const [signOutBusy, setSignOutBusy] = useState(false)
  const view = account.view
  const profile = account.details?.profile?.status === 'ready' ? account.details.profile.value : undefined
  const balance = account.details?.balance?.status === 'ready' ? account.details.balance : undefined
  const bonusWallets = balance?.bonusWallets.filter(wallet => isPositiveBalance(wallet.balance)) ?? []
  const showBonusRow = account.details?.balance?.status !== 'ready' || bonusWallets.length > 0
  const signedIn = view?.status === 'credential-stored'
  const accountInfoUrl = view === undefined ? undefined : new URL('/', view.links.usageUrl).href

  useEffect(() => { setFailedAvatarUrl(undefined) }, [profile?.avatarUrl])
  useEffect(() => { void refreshDeepSeekAccount() }, [refreshDeepSeekAccount, signedIn, account.revision])
  useEffect(() => () => { releasePlatformPage.current?.(); releasePlatformPage.current = undefined }, [])
  useEffect(() => {
    if (!signedIn) {
      releasePlatformPage.current?.()
      releasePlatformPage.current = undefined
    }
  }, [signedIn])

  const openPlatformPage = useCallback((page: 'usage' | 'top-up', event: MouseEvent<HTMLAnchorElement>): void => {
    const release = openDeepSeekPlatformPage(page, reason => {
      releasePlatformPage.current = undefined
      if (reason === 'returned' && page === 'top-up') void refreshDeepSeekAccount()
    })
    if (release !== undefined) {
      event.preventDefault()
      releasePlatformPage.current?.()
      releasePlatformPage.current = release
    }
  }, [openDeepSeekPlatformPage, refreshDeepSeekAccount])

  const requestSignOut = useCallback(async (): Promise<void> => {
    setCheckingSignOut(true)
    try { setSignOutImpact(await deepSeekAccount.hasRunningTasks()) }
    catch { setSignOutImpact('unknown') }
    finally { setCheckingSignOut(false) }
  }, [deepSeekAccount])

  const confirmSignOut = useCallback(async (): Promise<void> => {
    setSignOutBusy(true)
    setFailed(false)
    try {
      await deepSeekAccount.signOut()
      setSignOutImpact(undefined)
    } catch { setFailed(true) }
    finally { setSignOutBusy(false) }
  }, [deepSeekAccount])

  const dismissSignOut = useCallback((): void => {
    if (!signOutBusy) setSignOutImpact(undefined)
  }, [signOutBusy])

  if (!signedIn) {
    const attempt = view?.attempt
    const attemptLabel = attempt?.phase === 'initializing' ? t('deepSeekInitializing')
      : attempt?.phase === 'waiting-browser' ? t('deepSeekWaiting')
        : attempt?.phase === 'exchanging' || attempt?.phase === 'committing' ? t('deepSeekCompleting')
          : attempt?.phase === 'expired' ? t('deepSeekExpired')
            : attempt?.phase === 'failed' || account.failed ? t('deepSeekFailed') : t('deepSeekSignedOut')
    return <section className={css.signedOut} aria-label={t('deepSeekAccountNav')}>
      <div className={css.signedOutContent}>
        <div className={css.signedOutCopy}>
          <span className={css.signedOutTitle}>{t('deepSeekSignedOutTitle')}</span>
          <span className={css.signedOutDescription} role="status">{attemptLabel}</span>
        </div>
        <Button variant="primary" className={css.signInButton} disabled={view === undefined}
          onClick={openDeepSeekSignIn}>{t('deepSeekSignIn')}</Button>
      </div>
    </section>
  }

  return <section className={css.section} aria-label={t('deepSeekAccountNav')}>
    <div className={css.card}>
      <span className={css.avatar}>
        {profile?.avatarUrl && profile.avatarUrl !== failedAvatarUrl
          ? <img src={profile.avatarUrl} alt="" referrerPolicy="no-referrer"
            onError={() => { setFailedAvatarUrl(profile.avatarUrl ?? undefined) }} />
          : <IconUserOutlineMedium size={16} />}
      </span>
      <div className={css.identity}>
        <span className={css.name}>{profile?.name ?? t('deepSeekSignedIn')}</span>
        <span className={css.status} role="status">{account.failed ? t('deepSeekAccountUnavailable')
          : profile?.contact ?? (account.details?.profile === undefined ? t('deepSeekLoading') : t('deepSeekProfileUnavailable'))}</span>
      </div>
      <a className={css.accountInfo} href={accountInfoUrl} target="_blank" rel="noopener noreferrer">
        {t('deepSeekAccountInfo')}<IconRightUpOutlineRegular size={12} />
      </a>
    </div>

    <div className={css.balanceCard}>
      <div className={css.row}>
        <span>{t('deepSeekBalance')}</span>
        {balance !== undefined && balance.value.length > 0
          ? <span className={css.amount}>{balance.value.map(wallet => <span key={wallet.currency}>{formatBalance(wallet)}</span>)}</span>
          : account.details?.balance === undefined
            ? <span className={css.unavailable}>{t('deepSeekLoading')}</span>
            : <PlatformLink href={view.links.usageUrl} label={t('deepSeekBalanceUnavailable')} className={css.unavailableLink}
              onClick={event => { openPlatformPage('usage', event) }} />}
      </div>
      {showBonusRow && <><div className={css.divider} /><div className={css.row}>
        <span>{t('deepSeekBonusBalance')}</span>
        <span className={css.bonusValue}>
          {bonusWallets.length > 0
            ? <span className={css.amount}>{bonusWallets.map(wallet => <span key={wallet.currency}>{formatBalance(wallet)}</span>)}</span>
            : account.details?.balance === undefined ? <span className={css.unavailable}>{t('deepSeekLoading')}</span>
              : <PlatformLink href={view.links.usageUrl} label={t('deepSeekBalanceUnavailable')} className={css.unavailableLink}
                onClick={event => { openPlatformPage('usage', event) }} />}
        </span>
      </div></>}
      <div className={css.divider} />
      <div className={css.row}>
        <span className={css.secondary}>{t('deepSeekMore')}</span>
        <div className={css.links}>
          <PlatformLink href={view.links.usageUrl} label={t('deepSeekUsage')} className={css.linkButton}
            onClick={event => { openPlatformPage('usage', event) }} />
          <PlatformLink href={view.links.topUpUrl} label={t('deepSeekTopUp')} className={css.linkButton}
            onClick={event => { openPlatformPage('top-up', event) }} />
          <Button variant="primary" className={css.signOutButton} disabled={checkingSignOut} onClick={() => { void requestSignOut() }}>
            {t('deepSeekSignOut')}
          </Button>
        </div>
      </div>
    </div>
      {failed ? <p role="alert" className={css.error}>{t('deepSeekSignOutFailed')}</p> : null}
    {signOutImpact !== undefined ? <Modal open title={t('deepSeekSignOut')} closeLabel={t('cancel')} tone="warning"
      description={t(signOutImpact === 'unknown' ? 'deepSeekSignOutUnknown' : signOutImpact ? 'deepSeekSignOutRunning' : 'deepSeekSignOutDescription')}
      onClose={dismissSignOut} footer={<><Button variant="outline" disabled={signOutBusy} onClick={dismissSignOut}>{t('cancel')}</Button>
        <Button variant="primary" disabled={signOutBusy} onClick={() => { void confirmSignOut() }}>{t('deepSeekSignOut')}</Button></>} /> : null}
  </section>
}

function PlatformLink({ href, label, className, onClick }: {
  href: string | undefined
  label: string
  className: string | undefined
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void
}) {
  return <a className={className} href={href} aria-disabled={href === undefined} target="_blank" rel="noreferrer" onClick={onClick}>{label}</a>
}

function isPositiveBalance(value: string): boolean {
  return !value.startsWith('-') && /[1-9]/.test(value)
}
