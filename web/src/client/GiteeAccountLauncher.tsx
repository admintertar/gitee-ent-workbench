/** Gitee account launcher occupying DSH's native account-menu position. */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ICON_REGULAR_STROKE,
  IconBranchOutlineRegular,
  IconSettingsOutlineRegular,
  IconUserOutlineRegular,
  IconWorkspaceTreeOutlineRegular,
  Menu,
  type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SettingsLauncherOwnerProps } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { NS } from './locales.ts'
import { useWorkbenchSnapshot, type WorkbenchStore } from './workbenchStore.ts'
import css from './GiteeAccountLauncher.module.css'

export interface GiteeAccountLauncherProps {
  readonly wide?: boolean
  readonly settingsOpen?: boolean
  readonly settingsShortcut?: SettingsLauncherOwnerProps['settingsShortcut']
  readonly store: WorkbenchStore
  readonly t: TranslateNS<typeof NS>
  readonly openSettings?: SettingsLauncherOwnerProps['openSettings']
}

function LogoutIcon() {
  return (
    <svg width="14" height="14" viewBox="-.5 -.5 17 17" fill="none" aria-hidden="true" strokeWidth={ICON_REGULAR_STROKE}>
      <path
        vectorEffect="non-scaling-stroke"
        d="M5.5 1.5H3C2.17 1.5 1.5 2.17 1.5 3V13C1.5 13.83 2.17 14.5 3 14.5H5.5M5 8H14.5M10.5 4L14.5 8L10.5 12"
        stroke="currentColor"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function safeAvatarUrl(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : undefined
  } catch {
    return undefined
  }
}

export function GiteeAccountLauncher({
  wide,
  settingsOpen = false,
  settingsShortcut,
  store,
  t,
  openSettings,
}: GiteeAccountLauncherProps) {
  const snap = useWorkbenchSnapshot(store)
  const [open, setOpen] = useState(false)
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | undefined>()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const settingsWasOpen = useRef(false)
  const inset = snap.user !== null && wide === true

  const signedIn = snap.user !== null
  const displayName = snap.user?.name?.trim() || snap.user?.login || t('accountGuest')
  const avatarUrl = safeAvatarUrl(snap.user?.avatarUrl)
  const showAvatarImage = avatarUrl !== undefined && avatarUrl !== failedAvatarUrl
  const initial = Array.from(displayName)[0]?.toUpperCase() ?? ''

  useEffect(() => {
    setFailedAvatarUrl(undefined)
  }, [snap.user?.avatarUrl])

  useEffect(() => {
    if (settingsOpen && !settingsWasOpen.current) setOpen(false)
    settingsWasOpen.current = settingsOpen
  }, [settingsOpen])

  const closeMenu = useCallback(() => {
    setOpen(false)
  }, [])

  const selectMenuItem = useCallback((id: string) => {
    setOpen(false)
    if (id === 'settings') {
      triggerRef.current?.focus()
      openSettings?.('gitee-account')
    } else if (id === 'deepseek-account') {
      triggerRef.current?.focus()
      openSettings?.('account')
    } else if (id === 'logout') {
      void store.logout()
    }
  }, [openSettings, store])

  const projectChoices = snap.programs.length > 0 && snap.menuChoiceEnterpriseId === (snap.selectedEnterprise?.id ?? snap.activeProject?.enterprise.id)
    ? snap.programs.map(program => {
      const current = program.id === (snap.pendingProgram?.id ?? snap.activeProject?.program.id)
      return {
        id: `program:${program.id}`,
        label: current ? `${program.name} · ${t('accountCurrentProject')}` : program.name,
      }
    })
    : [{
      id: 'programs-empty',
      label: snap.menuChoicesLoading
        ? t('accountChoicesLoading')
        : snap.menuChoicesError ? t('accountChoicesFailed') : t('accountProjectsEmpty'),
      disabled: true,
    }]
  const currentEnterpriseId = snap.selectedEnterprise?.id ?? snap.activeProject?.enterprise.id
  const enterpriseChoices = snap.enterprises.length > 0
    ? snap.enterprises.map(enterprise => ({
      id: `enterprise:${enterprise.id}`,
      label: enterprise.id === currentEnterpriseId
        ? `${enterprise.name} · ${t('accountCurrentEnterprise')}`
        : enterprise.name,
    }))
    : [{
      id: 'enterprises-empty',
      label: snap.menuChoicesLoading
        ? t('accountChoicesLoading')
        : snap.menuChoicesError ? t('accountChoicesFailed') : t('accountEnterprisesEmpty'),
      disabled: true,
    }]

  const items: MenuEntry[] = [
    {
      id: 'settings',
      label: t('accountSettings'),
      icon: <IconSettingsOutlineRegular size={14} />,
      ...(settingsShortcut === undefined ? {} : { shortcut: settingsShortcut }),
    },
    {
      id: 'deepseek-account',
      label: t('deepSeekAccountSettings'),
      icon: <IconUserOutlineRegular size={14} />,
    },
    ...(signedIn
      ? [
        {
          id: 'switch-program',
          label: t('accountSwitchProject'),
          icon: <IconBranchOutlineRegular size={14} />,
          disabled: snap.busyAction !== null,
          submenu: projectChoices,
          onSubmenuOpen: () => { void store.loadMenuChoices('programs') },
        },
        {
          id: 'switch-enterprise',
          label: t('accountSwitchEnterprise'),
          icon: <IconWorkspaceTreeOutlineRegular size={14} />,
          disabled: snap.busyAction !== null,
          submenu: enterpriseChoices,
          onSubmenuOpen: () => { void store.loadMenuChoices('enterprises') },
        },
        {
          id: 'logout',
          label: t('accountLogout'),
          icon: <LogoutIcon />,
          disabled: snap.busyAction === 'logout',
        },
      ]
      : []),
  ]

  const selectChoice = (id: string): void => {
    if (id.startsWith('program:')) {
      const program = snap.programs.find(choice => `program:${choice.id}` === id)
      if (program !== undefined) {
        setOpen(false)
        void store.chooseProgram(program)
      }
    } else if (id.startsWith('enterprise:')) {
      const enterprise = snap.enterprises.find(choice => `enterprise:${choice.id}` === id)
      if (enterprise !== undefined) {
        setOpen(false)
        void store.chooseEnterprise(enterprise)
      }
    }
  }

  return (
    <div className={css.root} data-inset={inset}>
      <Menu
        open={open}
        side="top"
        portal
        autoFocus
        className={css.anchor}
        anchor={(
          <button
            ref={triggerRef}
            type="button"
            className={css.trigger}
            data-collapsed={!wide}
            data-signed-in={signedIn}
            data-open={open}
            aria-label={t('accountMenuAria')}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => { setOpen(prev => !prev) }}
          >
            <span className={css.avatar}>
              {showAvatarImage ? (
                <img
                  className={css.avatarImage}
                  src={avatarUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={() => { setFailedAvatarUrl(avatarUrl) }}
                />
              ) : signedIn && initial ? (
                <span>{initial}</span>
              ) : (
                <IconUserOutlineRegular size={14} />
              )}
            </span>
            {wide !== false ? <span className={css.label}>{displayName}</span> : null}
          </button>
        )}
        items={items}
        onClose={closeMenu}
        onSelect={id => {
          if (id.startsWith('program:') || id.startsWith('enterprise:')) selectChoice(id)
          else selectMenuItem(id)
        }}
      />
    </div>
  )
}
