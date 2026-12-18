/** Local directory binding and native folder browser integration. */
import { useState, type FormEvent } from 'react'
import { Button, IconFolderOpenOutlineRegular, Input, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { DirectoryFlowOwnerProps } from '@deepseek-ai/dsh-client-ui-workspace/client'
import { cx } from '../../cx.ts'
import { useWorkbenchSnapshot } from '../../workbenchStore.ts'
import { FailureBanner, SetupProgress, currentSetupStep, setupCss as css, type DirectorySetupViewProps } from './setupShared.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    'directory.browser': {
      scope: 'root'
      props: DirectoryFlowOwnerProps
      inject: Record<string, never>
    }
  }
}

export function DirectorySetupView({ store, t, renderFactorySlot, manualPath, setManualPath }: DirectorySetupViewProps) {
  const snap = useWorkbenchSnapshot(store)
  const activeStep = currentSetupStep(snap.phase, snap.recoveryError?.kind)
  const [browseOpen, setBrowseOpen] = useState(false)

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
