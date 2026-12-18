/** Shared setup cards, progress steps, and error presentation. */
import { IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ReactNode } from 'react'
import type { PropsRenderFactories, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { cx } from '../../cx.ts'
import type { FailureKind } from '../../types.ts'
import type { NS } from '../../locales.ts'
import type { WorkbenchStore } from '../../workbenchStore.ts'
import css from './SetupViews.module.css'

export interface SetupViewProps {
  readonly store: WorkbenchStore
  readonly t: TranslateNS<typeof NS>
}

export type DirectorySetupViewProps = SetupViewProps & Pick<PropsRenderFactories, 'renderFactorySlot'> & {
  readonly manualPath: string
  readonly setManualPath: (path: string) => void
}

/** Short-lived credentials stay in the mounted setup flow and never enter persisted browser state. */
export interface OAuthFormState {
  readonly clientId: string
  readonly setClientId: (value: string) => void
  readonly clientIdDirty: boolean
  readonly setClientIdDirty: (value: boolean) => void
  readonly clientSecret: string
  readonly setClientSecret: (value: string) => void
}

export interface McpTokenFormState {
  readonly mcpToken: string
  readonly setMcpToken: (value: string) => void
}

/** Official Gitee guide for issuing enterprise MCP access tokens. */
export const MCP_DOC_URL = 'https://gitee.com/oschina/mcp-gitee-ent/blob/master/README_CN.md'

export function FailureBanner({ message }: { readonly message: string }) {
  return (
    <div className={cx(css.banner, css.bannerError)} role="alert">
      <IconWarningOutlineRegular size={16} />
      <span>{message}</span>
    </div>
  )
}

/** Map setup and recovery phases onto the same four-step progress indicator. */
export function currentSetupStep(phase: string, failureKind: FailureKind | undefined): number {
  if (phase === 'enterprises') return 1
  if (phase === 'mcp-token' || phase === 'programs') return 2
  if (phase === 'bind-directory') return 3
  if (phase === 'recovery-error' && failureKind === 'unauthorized') return 0
  if (phase === 'recovery-error' && (failureKind === 'mcp-token-required' || failureKind === 'forbidden' || failureKind === 'not-found')) return 2
  if (phase === 'recovery-error' || phase === 'recovering') return 3
  return 0
}

/** Keep the onboarding progress alongside the current feature view. */
export function SetupProgress({ activeStep, t }: { readonly activeStep: number; readonly t: SetupViewProps['t'] }) {
  const steps = [
    t('setupStepConnect'),
    t('setupStepEnterprise'),
    t('setupStepProject'),
    t('setupStepDirectory'),
  ]

  return (
    <ol className={css.progress} aria-label={t('setupProgress')}>
      {steps.map((label, index) => (
        <li key={label}
          className={cx(css.progressStep, index === activeStep && css.progressStepCurrent, index < activeStep && css.progressStepDone)}
          aria-current={index === activeStep ? 'step' : undefined}>
          <span className={css.progressNumber}>{index + 1}</span>
          <span className={css.progressLabel}>{label}</span>
        </li>
      ))}
    </ol>
  )
}

export function SetupPage({ children, wide = false }: { readonly children: ReactNode; readonly wide?: boolean }) {
  return <section className={css.stage}><div className={wide ? cx(css.card, css.cardWide) : css.card}>{children}</div></section>
}

export { css as setupCss }
