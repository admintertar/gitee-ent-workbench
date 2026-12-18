/** Secure MCP credential entry and save behavior. */
import type { FormEvent } from 'react'
import { Button, IconShieldOutlineRegular, Input, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useWorkbenchSnapshot } from '../../workbenchStore.ts'
import { cx } from '../../cx.ts'
import { FailureBanner, MCP_DOC_URL, setupCss as css, type McpTokenFormState, type SetupViewProps } from './setupShared.tsx'

export function McpTokenSetupView({ store, t, form }: SetupViewProps & { readonly form: McpTokenFormState }) {
  const snap = useWorkbenchSnapshot(store)
  const { mcpToken, setMcpToken } = form
  const handleSaveToken = (event: FormEvent) => {
    event.preventDefault()
    const value = mcpToken
    // Clear the secret from the input immediately while the Host persists it.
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
