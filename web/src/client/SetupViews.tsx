/** Onboarding, authentication, enterprise/program selection, directory binding, and recovery surfaces. */
import { useEffect, useState, type FormEvent } from 'react'
import {
  Button,
  IconChevronRightOutlineRegular,
  IconCopyOutlineRegular,
  IconFolderOpenOutlineRegular,
  IconLoadingOutlineRegular,
  IconRefreshOutlineRegular,
  IconSearchOutlineRegular,
  IconShieldOutlineRegular,
  IconWarningOutlineRegular,
  Input,
  StateDot,
  Tag,
  useClipboardCopy,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRenderFactories, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DirectoryFlowOwnerProps } from '@deepseek-ai/dsh-client-ui-workspace/client'
import { OAUTH_CALLBACK_PATH } from './api.ts'
import { cx } from './cx.ts'
import type { FailureKind } from './types.ts'
import type { NS } from './locales.ts'
import { useWorkbenchSnapshot, type WorkbenchStore } from './workbenchStore.ts'
import css from './SetupViews.module.css'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    'directory.browser': {
      scope: 'root'
      props: DirectoryFlowOwnerProps
      inject: Record<string, never>
    }
  }
}

const MCP_DOC_URL = 'https://gitee.com/oschina/mcp-gitee-ent/blob/master/README_CN.md'

export interface SetupViewsProps {
  readonly store: WorkbenchStore
  readonly t: TranslateNS<typeof NS>
  readonly renderFactorySlot: PropsRenderFactories['renderFactorySlot']
}

function FailureBanner({ message }: { readonly message: string }) {
  return (
    <div className={cx(css.banner, css.bannerError)} role="alert">
      <IconWarningOutlineRegular size={16} />
      <span>{message}</span>
    </div>
  )
}

/** Assign the current setup or recovery state to its step in the four-part entry flow. */
function currentSetupStep(phase: string, failureKind: FailureKind | undefined): number {
  if (phase === 'enterprises') return 1
  if (phase === 'mcp-token' || phase === 'programs') return 2
  if (phase === 'bind-directory') return 3
  if (phase === 'recovery-error' && failureKind === 'unauthorized') return 0
  if (phase === 'recovery-error' && (failureKind === 'mcp-token-required' || failureKind === 'forbidden' || failureKind === 'not-found')) return 2
  if (phase === 'recovery-error' || phase === 'recovering') return 3
  return 0
}

/** Render setup progress beside the active view so it never occupies a sidebar slot. */
function SetupProgress({ activeStep, t }: { readonly activeStep: number; readonly t: SetupViewsProps['t'] }) {
  const steps = [
    t('setupStepConnect'),
    t('setupStepEnterprise'),
    t('setupStepProject'),
    t('setupStepDirectory'),
  ]

  return (
    <ol className={css.progress} aria-label={t('setupProgress')}>
      {steps.map((label, index) => (
        <li
          key={label}
          className={cx(
            css.progressStep,
            index === activeStep && css.progressStepCurrent,
            index < activeStep && css.progressStepDone,
          )}
          aria-current={index === activeStep ? 'step' : undefined}
        >
          <span className={css.progressNumber}>{index + 1}</span>
          <span className={css.progressLabel}>{label}</span>
        </li>
      ))}
    </ol>
  )
}

export function SetupViews({ store, t, renderFactorySlot }: SetupViewsProps) {
  const snap = useWorkbenchSnapshot(store)
  const [clientId, setClientId] = useState(snap.oauthClientIdHint ?? '')
  const [clientIdDirty, setClientIdDirty] = useState(false)
  const [clientSecret, setClientSecret] = useState('')
  const [mcpToken, setMcpToken] = useState('')
  const [manualPath, setManualPath] = useState(() => {
    const enterpriseId = snap.selectedEnterprise?.id
    const programId = snap.pendingProgram?.id
    if (enterpriseId !== undefined && programId !== undefined) {
      return snap.persisted.bindings[`${enterpriseId}:${programId}`]?.localRootPath ?? ''
    }
    return ''
  })
  const [browseOpen, setBrowseOpen] = useState(false)

  useEffect(() => {
    if (clientIdDirty || !snap.oauthClientIdHint || snap.oauthClientIdHint === clientId) return
    setClientId(snap.oauthClientIdHint)
  }, [clientIdDirty, clientId, snap.oauthClientIdHint])

  useEffect(() => {
    if (snap.phase !== 'bind-directory') return
    const enterpriseId = snap.selectedEnterprise?.id
    const programId = snap.pendingProgram?.id
    if (enterpriseId === undefined || programId === undefined) return
    const existing = snap.persisted.bindings[`${enterpriseId}:${programId}`]?.localRootPath
    if (existing) {
      setManualPath(existing)
    }
  }, [snap.phase, snap.selectedEnterprise?.id, snap.pendingProgram?.id, snap.persisted.bindings])

  const callbackUrl = snap.oauthRedirectUri ?? (typeof window !== 'undefined'
    ? `${window.location.origin}${OAUTH_CALLBACK_PATH}`
    : OAUTH_CALLBACK_PATH)
  const { copied: callbackCopied, onCopy: copyCallback } = useClipboardCopy(callbackUrl)
  const { copied: authorizationLinkCopied, onCopy: copyAuthorizationLink } = useClipboardCopy(snap.oauthAuthorizationUrl ?? '')
  const activeStep = currentSetupStep(snap.phase, snap.recoveryError?.kind)

  if (snap.phase === 'booting' || snap.phase === 'recovering') {
    return (
      <section className={css.stage} aria-busy="true">
        <div className={css.card}>
          <SetupProgress activeStep={activeStep} t={t} />
          <div className={css.header}>
            <span className={css.kicker}>{t('brandSubtitle')}</span>
            <h1 className={css.title}>{t('panel')}</h1>
          </div>
          <div className={css.loadingBlock} role="status">
            <StateDot state="ongoing" size={14} />
            <span>{snap.phase === 'recovering' ? t('loadingRecover') : t('loadingStatus')}</span>
          </div>
        </div>
      </section>
    )
  }

  if (snap.phase === 'recovery-error') {
    const failure = snap.error ?? snap.recoveryError
    const recent = snap.persisted.recentProject
    const loadingChoices = snap.busyAction === 'enterprises' || snap.busyAction === 'programs'
    const workbenchRouteUnavailable = failure?.status === 404 && failure.code === 'host-route-not-found'
    return (
      <section className={css.stage}>
        <div className={css.card}>
          <SetupProgress activeStep={activeStep} t={t} />
          <div className={css.header}>
            <div className={css.kickerRow}>
              <span className={css.kicker}>{t('brandSubtitle')}</span>
              {recent ? <Tag tone="neutral">{`${recent.enterpriseName} / ${recent.programName}`}</Tag> : null}
            </div>
            <h1 className={css.title}>{t('recoveryErrorTitle')}</h1>
          </div>
          {failure ? <FailureBanner message={workbenchRouteUnavailable ? t('recoveryHostUnavailable') : failure.message} /> : null}
          {loadingChoices ? (
            <div className={css.loadingBlock} role="status">
              <StateDot state="ongoing" size={14} />
              <span>{t('loadingProjectChoices')}</span>
            </div>
          ) : null}
          <div className={cx(css.actions, css.actionsSpread)}>
            {!workbenchRouteUnavailable ? (
              <Button variant="ghost" size="sm" disabled={snap.busyAction !== null} onClick={() => { void store.goToEnterprises() }}>
                {t('recoveryPickProject')}
              </Button>
            ) : null}
            <div className={css.actions}>
              {failure?.kind === 'unauthorized' ? (
                <Button variant="primary" size="sm" onClick={() => { void store.logout() }}>
                  {t('recoveryReauth')}
                </Button>
              ) : null}
              {failure?.kind === 'mcp-token-required' || failure?.kind === 'forbidden' ? (
                <Button variant="primary" size="sm" onClick={() => { store.goToMcpStep('recover') }}>
                  {t('recoveryFixToken')}
                </Button>
              ) : null}
              {failure?.kind !== 'unauthorized' && failure?.kind !== 'mcp-token-required' ? (
                <Button
                  variant="primary"
                  size="sm"
                  icon={<IconRefreshOutlineRegular size={14} />}
                  disabled={snap.busyAction !== null}
                  onClick={() => { void store.bootstrap() }}
                >
                  {t('recoveryRetry')}
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      </section>
    )
  }

  if (snap.phase === 'oauth') {
    const hostSecretMatchesClient = snap.oauthSecretConfigured && clientId.trim() === (snap.oauthClientIdHint ?? '')
    const handleOAuthSubmit = (event: FormEvent) => {
      event.preventDefault()
      void store.startOAuth(clientId, clientSecret)
      setClientSecret('')
    }
    return (
      <section className={css.stage}>
        <div className={css.card}>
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

          <form className={css.form} onSubmit={handleOAuthSubmit}>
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
                  <Input
                    value={clientId}
                    onChange={event => {
                      setClientIdDirty(true)
                      setClientId(event.target.value)
                    }}
                    placeholder={t('clientIdPlaceholder')}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
                <label className={css.field}>
                  <span className={css.label}>{t('clientSecretLabel')}</span>
                  <Input
                    type="password"
                    value={clientSecret}
                    onChange={event => { setClientSecret(event.target.value) }}
                    placeholder={hostSecretMatchesClient
                      ? t('clientSecretPreconfiguredPlaceholder')
                      : t('clientSecretForCustomClientPlaceholder')}
                    autoComplete="new-password"
                  />
                </label>
              </div>
            </details>
            <div className={cx(css.actions, snap.desktopHost && snap.oauthAuthorizationUrl && css.authorizationActions)}>
              {snap.desktopHost && snap.oauthAuthorizationUrl ? (
                <>
                  <div className={css.authorizationLinkActions}>
                    <Button type="button" variant="outline" icon={<IconCopyOutlineRegular size={14} />} onClick={copyAuthorizationLink}>
                      {authorizationLinkCopied ? t('copiedOAuthLink') : t('copyOAuthLinkAction')}
                    </Button>
                    <span className={css.oauthLinkExpiry}>{t('oauthLinkExpiry')}</span>
                  </div>
                  <Button type="button" variant="primary" icon={<IconLoadingOutlineRegular className={css.spinner} size={14} />}
                    onClick={() => { store.reopenOAuthAuthorization() }}>
                    {t('authorizing')}
                  </Button>
                </>
              ) : (
                <Button
                  type="submit"
                  variant="primary"
                  disabled={snap.busyAction === 'oauth-start' || !clientId.trim() || (!clientSecret && !hostSecretMatchesClient)}
                  icon={snap.busyAction === 'oauth-start'
                    ? <IconLoadingOutlineRegular className={css.spinner} size={14} />
                    : undefined}
                >
                  {snap.busyAction === 'oauth-start' ? t('authorizing') : t('authorizeAction')}
                </Button>
              )}
            </div>
          </form>
        </div>
      </section>
    )
  }

  if (snap.phase === 'enterprises') {
    const displayUser = snap.user?.name || snap.user?.login
    return (
      <section className={css.stage}>
        <div className={css.card}>
          <SetupProgress activeStep={activeStep} t={t} />
          <div className={css.header}>
            <div className={css.kickerRow}>
              <span className={css.kicker}>{t('brandSubtitle')}</span>
              {displayUser ? <Tag tone="success">{displayUser}</Tag> : null}
            </div>
            <h1 className={css.title}>{t('enterpriseTitle')}</h1>
            <p className={css.desc}>{t('enterpriseDesc')}</p>
          </div>

          {snap.oauthNotice === 'success' ? (
            <div className={cx(css.banner, css.bannerSuccess)} role="status">{t('oauthSuccessBanner')}</div>
          ) : null}
          {snap.error ? <FailureBanner message={snap.error.message} /> : null}

          {snap.enterprises.length === 0 ? (
            <div className={css.emptyState}>{t('enterpriseEmpty')}</div>
          ) : (
            <ul className={css.list}>
              {snap.enterprises.map(enterprise => (
                <li key={enterprise.id}>
                  <button
                    type="button"
                    className={css.choiceButton}
                    disabled={snap.busyAction !== null}
                    onClick={() => { void store.chooseEnterprise(enterprise) }}
                  >
                    <div className={css.choiceMeta}>
                      <span className={css.choiceTitle}>{enterprise.name}</span>
                      <span className={css.choiceSub}>
                        {enterprise.path ? `${enterprise.path} · ID ${enterprise.id}` : `ID ${enterprise.id}`}
                      </span>
                    </div>
                    <IconChevronRightOutlineRegular size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className={cx(css.actions, css.actionsSpread)}>
            <Button variant="ghost" size="sm" onClick={() => { void store.logout() }}>
              {t('navLogout')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              icon={<IconRefreshOutlineRegular size={14} />}
              disabled={snap.busyAction !== null}
              onClick={() => { void store.goToEnterprises() }}
            >
              {t('enterpriseReload')}
            </Button>
          </div>
        </div>
      </section>
    )
  }

  if (snap.phase === 'mcp-token') {
    const handleSaveToken = (event: FormEvent) => {
      event.preventDefault()
      const value = mcpToken
      setMcpToken('')
      void store.saveMcpToken(value)
    }
    return (
      <section className={css.stage}>
        <div className={css.card}>
          <div className={css.header}>
            <div className={css.kickerRow}>
              <span className={css.kicker}>{snap.selectedEnterprise?.name ?? t('brandSubtitle')}</span>
              <Tag tone={snap.mcpTokenConfigured ? 'success' : 'warning'}>
                {snap.mcpTokenConfigured ? t('mcpConfiguredBadge') : t('mcpMissingBadge')}
              </Tag>
            </div>
            <h1 className={css.title}>{t('mcpTitle')}</h1>
            <p className={css.desc}>{t('mcpDesc')}</p>
          </div>

          {snap.error ? <FailureBanner message={snap.error.message} /> : null}

          <form className={css.form} onSubmit={handleSaveToken}>
            <label className={css.field}>
              <span className={css.label}>{t('mcpInputLabel')}</span>
              <Input
                type="password"
                icon={<IconShieldOutlineRegular size={16} />}
                value={mcpToken}
                onChange={event => { setMcpToken(event.target.value) }}
                placeholder={t('mcpInputPlaceholder')}
                autoComplete="new-password"
                spellCheck={false}
              />
            </label>
            <div>
              <a className={css.link} href={MCP_DOC_URL} target="_blank" rel="noopener noreferrer">
                {t('mcpGuideLink')}
              </a>
            </div>
            <div className={cx(css.actions, css.actionsSpread)}>
              <Button variant="ghost" size="sm" onClick={() => { void store.goToEnterprises() }}>
                {t('programSwitchEnterprise')}
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={snap.busyAction === 'save-mcp' || !mcpToken.trim()}
              >
                {snap.busyAction === 'save-mcp' ? t('mcpSaving') : t('mcpSaveAction')}
              </Button>
            </div>
          </form>
        </div>
      </section>
    )
  }

  if (snap.phase === 'programs') {
    const handleSearch = (event: FormEvent) => {
      event.preventDefault()
      if (snap.selectedEnterprise) {
        void store.loadProgramsList(snap.selectedEnterprise, snap.programSearch)
      }
    }
    return (
      <section className={css.stage}>
        <div className={cx(css.card, css.cardWide)}>
          <SetupProgress activeStep={activeStep} t={t} />
          <div className={css.header}>
            <div className={css.kickerRow}>
              <span className={css.kicker}>{snap.selectedEnterprise?.name ?? t('brandSubtitle')}</span>
              <Tag tone="success">{t('mcpConfiguredBadge')}</Tag>
            </div>
            <h1 className={css.title}>{t('programTitle')}</h1>
            <p className={css.desc}>{t('programDesc')}</p>
          </div>

          {snap.error ? <FailureBanner message={snap.error.message} /> : null}

          <form className={css.toolbarRow} onSubmit={handleSearch}>
            <Input
              className={cx(css.searchWrap)}
              icon={<IconSearchOutlineRegular size={16} />}
              value={snap.programSearch}
              onChange={event => { store.setProgramSearch(event.target.value) }}
              placeholder={t('programSearchPlaceholder')}
            />
            <Button type="submit" variant="outline" size="sm" disabled={snap.busyAction === 'programs'}>
              {snap.busyAction === 'programs' ? <IconLoadingOutlineRegular size={14} /> : t('refreshData')}
            </Button>
          </form>

          {snap.programs.length === 0 ? (
            <div className={css.emptyState}>{t('programEmpty')}</div>
          ) : (
            <ul className={css.list}>
              {snap.programs.map(program => {
                const existingBinding = snap.selectedEnterprise
                  ? snap.persisted.bindings[`${snap.selectedEnterprise.id}:${program.id}`]
                  : undefined
                return (
                  <li key={program.id}>
                    <button
                      type="button"
                      className={css.choiceButton}
                      disabled={snap.busyAction !== null}
                      onClick={() => { void store.chooseProgram(program) }}
                    >
                      <div className={css.choiceMeta}>
                        <span className={css.choiceTitle}>{program.name}</span>
                        <span className={css.choiceSub}>
                          {existingBinding
                            ? `${existingBinding.localRootPath}`
                            : program.description || `Program #${program.id}`}
                        </span>
                      </div>
                      {existingBinding ? <Tag tone="info">{t('navSwitchProject')}</Tag> : <IconChevronRightOutlineRegular size={16} />}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}

          <div className={cx(css.actions, css.actionsSpread)}>
            <Button variant="ghost" size="sm" onClick={() => { void store.goToEnterprises() }}>
              {t('programSwitchEnterprise')}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => { store.goToMcpStep('programs') }}>
              {t('navMcpSettings')}
            </Button>
          </div>
        </div>
      </section>
    )
  }

  // 'bind-directory'
  const handleBindSubmit = (event: FormEvent) => {
    event.preventDefault()
    void store.bindDirectory(manualPath)
  }

  return (
    <section className={css.stage}>
      <div className={css.card}>
        <SetupProgress activeStep={activeStep} t={t} />
        <div className={css.header}>
          <div className={css.kickerRow}>
            <span className={css.kicker}>{snap.selectedEnterprise?.name}</span>
            <Tag tone="info">{snap.pendingProgram?.name}</Tag>
          </div>
          <h1 className={css.title}>{t('directoryTitle')}</h1>
          <p className={css.desc}>{t('directoryDesc')}</p>
        </div>

        {snap.error ? <FailureBanner message={snap.error.message} /> : null}

        <div className={css.repoTree}>
          <span className={css.repoTreeRoot}>{`${manualPath.trim() || `${snap.pendingProgram?.name ?? 'project-root'}/`}`}</span>
          <span className={css.repoTreeChild}>├── frontend/</span>
          <span className={css.repoTreeChild}>├── backend/</span>
          <span className={css.repoTreeChild}>└── mobile/</span>
        </div>

        <form className={css.form} onSubmit={handleBindSubmit}>
          <div className={css.toolbarRow}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={<IconFolderOpenOutlineRegular size={14} />}
              disabled={snap.busyAction === 'bind-directory'}
              onClick={() => { setBrowseOpen(true) }}
            >
              {t('directoryPickAction')}
            </Button>
          </div>

          <label className={css.field}>
            <span className={css.label}>{t('directoryManualLabel')}</span>
            <Input
              value={manualPath}
              onChange={event => { setManualPath(event.target.value) }}
              placeholder={t('directoryManualPlaceholder')}
              spellCheck={false}
            />
          </label>

          <div className={cx(css.actions, css.actionsSpread)}>
            <Button variant="ghost" size="sm" onClick={() => { void store.goToPrograms() }}>
              {t('directoryBackProjects')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={snap.busyAction === 'bind-directory' || !manualPath.trim()}
            >
              {snap.busyAction === 'bind-directory' ? t('directoryBinding') : t('directoryConfirm')}
            </Button>
          </div>
        </form>
      </div>

      {browseOpen
        ? renderFactorySlot('directory.browser', {
          open: true,
          busy: snap.busyAction === 'bind-directory',
          onPicked: (pickedPath: string) => {
            setBrowseOpen(false)
            setManualPath(pickedPath)
            store.setError(undefined)
          },
          onCancel: () => { setBrowseOpen(false) },
          onError: (message: string) => {
            setBrowseOpen(false)
            store.setError({
              status: 400,
              code: 'directory-picker-failed',
              message,
              kind: 'invalid-input',
            })
          },
        }, { fallback: null })
        : null}
    </section>
  )
}
