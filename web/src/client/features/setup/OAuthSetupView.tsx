/** Render OAuth setup while keeping client secrets in transient form state. */
import { useEffect, type FormEvent } from 'react'
import { Button, IconCopyOutlineRegular, IconLoadingOutlineRegular, Input, Tag, useClipboardCopy } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { OAUTH_CALLBACK_PATH } from '../../api.ts'
import { useWorkbenchSnapshot } from '../../workbenchStore.ts'
import { FailureBanner, SetupPage, SetupProgress, currentSetupStep, setupCss as css, type OAuthFormState, type SetupViewProps } from './setupShared.tsx'

/** Present OAuth setup and keep Desktop's system-browser authorization flow recoverable. */
export function OAuthSetupView({ store, t, form }: SetupViewProps & { readonly form: OAuthFormState }) {
  const snap = useWorkbenchSnapshot(store)
  const { clientId, setClientId, clientIdDirty, setClientIdDirty, clientSecret, setClientSecret } = form

  useEffect(() => {
    if (clientIdDirty || !snap.oauthClientIdHint || snap.oauthClientIdHint === clientId) return
    setClientId(snap.oauthClientIdHint)
  }, [clientIdDirty, clientId, snap.oauthClientIdHint])

  const callbackUrl = snap.oauthRedirectUri ?? (typeof window !== 'undefined'
    ? `${window.location.origin}${OAUTH_CALLBACK_PATH}`
    : OAUTH_CALLBACK_PATH)
  const { copied: callbackCopied, onCopy: copyCallback } = useClipboardCopy(callbackUrl)
  const { copied: authorizationLinkCopied, onCopy: copyAuthorizationLink } = useClipboardCopy(snap.oauthAuthorizationUrl ?? '')
  const activeStep = currentSetupStep(snap.phase, snap.recoveryError?.kind)
  const hostSecretMatchesClient = snap.oauthSecretConfigured && clientId.trim() === (snap.oauthClientIdHint ?? '')

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    void store.startOAuth(clientId, clientSecret)
    setClientSecret('')
  }

  return (
    <SetupPage>
      <SetupProgress activeStep={activeStep} t={t} />
      <div className={css.header}>
        <div className={css.kickerRow}>
          <span className={css.kicker}>{t('brandSubtitle')}</span>
          <Tag tone="outline">OAuth 2.0</Tag>
          {snap.oauthSecretConfigured ? <Tag tone="success">{t('clientSecretPreconfiguredBadge')}</Tag> : null}
          {snap.mcpTokenConfigured ? <Tag tone="success">{t('mcpConfiguredBadge')}</Tag> : null}
        </div>
        <h1 className={css.title}>{t('oauthTitle')}</h1>
        <p className={css.desc}>{t('oauthDesc')}</p>
      </div>

      {snap.oauthNotice === 'failed' ? <FailureBanner message={t('oauthFailedBanner')} /> : null}
      {snap.error ? <FailureBanner message={snap.error.message} /> : null}

      <form className={css.form} onSubmit={handleSubmit}>
        <p className={css.hint}>
          {t('oauthClientSettingsHint')}{' '}
          <a className={css.inlineLink} href="https://gitee.com/oauth/applications" target="_blank" rel="noreferrer">
            {t('oauthClientSettingsLink')}
          </a>
        </p>
        <details className={css.oauthSettings}>
          <summary className={css.oauthSettingsSummary}>{t('oauthClientSettingsSummary')}</summary>
          <div className={css.oauthSettingsFields}>
            <div className={css.field}>
              <span className={css.label}>{t('oauthCallbackLabel')}</span>
              <div className={css.codeBox}>
                <code className={css.codeText}>{callbackUrl}</code>
                <Button type="button" variant="outline" size="sm" icon={<IconCopyOutlineRegular size={14} />} onClick={copyCallback}>
                  {callbackCopied ? t('copiedCallback') : t('copyCallback')}
                </Button>
              </div>
              <p className={css.hint}>{t('oauthCallbackHint')}</p>
            </div>
            <label className={css.field}>
              <span className={css.label}>{t('clientIdLabel')}</span>
              <Input value={clientId} onChange={event => { setClientIdDirty(true); setClientId(event.target.value) }}
                placeholder={t('clientIdPlaceholder')} autoComplete="off" spellCheck={false} />
            </label>
            <label className={css.field}>
              <span className={css.label}>{t('clientSecretLabel')}</span>
              <Input type="password" value={clientSecret} onChange={event => { setClientSecret(event.target.value) }}
                placeholder={hostSecretMatchesClient ? t('clientSecretPreconfiguredPlaceholder') : t('clientSecretForCustomClientPlaceholder')}
                autoComplete="new-password" />
            </label>
          </div>
        </details>
        <div className={css.actions + (snap.desktopHost && snap.oauthAuthorizationUrl ? ' ' + css.authorizationActions : '')}>
          {snap.desktopHost && snap.oauthAuthorizationUrl ? <>
            <div className={css.authorizationLinkActions}>
              <Button type="button" variant="outline" icon={<IconCopyOutlineRegular size={14} />} onClick={copyAuthorizationLink}>
                {authorizationLinkCopied ? t('copiedOAuthLink') : t('copyOAuthLinkAction')}
              </Button>
              <span className={css.oauthLinkExpiry}>{t('oauthLinkExpiry')}</span>
            </div>
            <Button type="button" variant="primary" icon={<IconLoadingOutlineRegular className={css.spinner} size={14} />}
              onClick={() => { store.reopenOAuthAuthorization() }}>{t('authorizing')}</Button>
          </> : <Button type="submit" variant="primary"
            disabled={snap.busyAction === 'oauth-start' || !clientId.trim() || (!clientSecret && !hostSecretMatchesClient)}
            icon={snap.busyAction === 'oauth-start' ? <IconLoadingOutlineRegular className={css.spinner} size={14} /> : undefined}>
            {snap.busyAction === 'oauth-start' ? t('authorizing') : t('authorizeAction')}
          </Button>}
        </div>
      </form>
    </SetupPage>
  )
}
