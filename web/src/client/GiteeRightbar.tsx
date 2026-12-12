/** Full-replacement right column: active work item context + v1 test/bug placeholder panel. */
import { useMemo } from 'react'
import {
  Button,
  IconCheckOutlineRegular,
  IconCopyOutlineRegular,
  IconNewChatOutlineRegular,
  IconRightUpOutlineRegular,
  IconShieldOutlineRegular,
  StateDot,
  Tag,
  useClipboardCopy,
  type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { WorkbenchSlotInjected } from './GiteeSidebar.tsx'
import type { NS } from './locales.ts'
import { buildWorkItemPrompt } from './normalize.ts'
import type { WorkItemCategory, WorkItemSummary } from './types.ts'
import { useWorkbenchSnapshot } from './workbenchStore.ts'
import css from './GiteeRightbar.module.css'

export type GiteeRightbarProps =
  & PropsRuntime<'rightbar'>
  & PropsLocale<typeof NS>
  & InjectFace<WorkbenchSlotInjected>

function categoryTone(category: WorkItemCategory): TagTone {
  switch (category) {
    case 'requirement':
      return 'info'
    case 'bug':
      return 'danger'
    case 'task':
      return 'success'
    case 'other':
      return 'neutral'
  }
}

function safeExternalUrl(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : undefined
  } catch {
    return undefined
  }
}

export function GiteeRightbar({ width, canShow, store, t }: GiteeRightbarProps) {
  const snap = useWorkbenchSnapshot(store)
  const issues = snap.issuePage?.issues ?? []

  const selectedItem: WorkItemSummary | undefined = useMemo(() => {
    const query = snap.issueQuery.trim().toLowerCase()
    const filtered = issues.filter((item) => {
      if (snap.categoryFilter !== 'all' && item.category !== snap.categoryFilter) return false
      if (!query) return true
      return (
        item.title.toLowerCase().includes(query)
        || item.ident.toLowerCase().includes(query)
        || item.stateName.toLowerCase().includes(query)
      )
    })
    return filtered.find(item => item.id === snap.selectedWorkItemId) ?? filtered[0]
  }, [issues, snap.categoryFilter, snap.issueQuery, snap.selectedWorkItemId])

  const promptPreview = useMemo(() => {
    if (!snap.activeProject || !selectedItem) return ''
    return buildWorkItemPrompt({
      enterpriseName: snap.activeProject.enterprise.name,
      programName: snap.activeProject.program.name,
      localRootPath: snap.activeProject.binding.localRootPath,
      repositories: snap.projectData?.repositories ?? [],
      item: selectedItem,
    })
  }, [snap.activeProject, snap.projectData?.repositories, selectedItem])

  const { copied, onCopy } = useClipboardCopy(promptPreview)

  if (snap.phase !== 'workbench' || snap.activeProject === undefined || !canShow || width <= 0) {
    return null
  }

  const repositories = snap.projectData?.repositories ?? []
  const bugCount = issues.filter(item => item.category === 'bug').length
  const externalUrl = safeExternalUrl(selectedItem?.htmlUrl)

  return (
    <aside className={css.panel} style={{ width }} aria-label={t('rightTitle')}>
      {selectedItem ? (
        <section className={css.card}>
          <div className={css.badges}>
            <Tag tone={categoryTone(selectedItem.category)}>{selectedItem.typeLabel}</Tag>
            <Tag tone="outline">{selectedItem.ident}</Tag>
            <Tag tone="neutral">{selectedItem.stateName}</Tag>
          </div>
          <h2 className={css.itemTitle}>{selectedItem.title}</h2>
          <div className={css.metaRow}>
            {selectedItem.assigneeName ? <span>{`负责人：${selectedItem.assigneeName}`}</span> : null}
            {externalUrl ? (
              <a className={css.externalLink} href={externalUrl} target="_blank" rel="noopener noreferrer">
                <span>Gitee</span>
                <IconRightUpOutlineRegular size={12} />
              </a>
            ) : null}
          </div>
          <div className={css.actions}>
            <Button
              variant="primary"
              size="sm"
              icon={<IconNewChatOutlineRegular size={14} />}
              disabled={snap.busyAction === 'launch-session'}
              onClick={() => { void store.launchWorkItemSession(selectedItem) }}
            >
              {snap.busyAction === 'launch-session' ? t('launchingSession') : t('launchSessionAction')}
            </Button>
            <div className={css.actionRow}>
              <Button
                variant="outline"
                size="sm"
                icon={copied ? <IconCheckOutlineRegular size={13} /> : <IconCopyOutlineRegular size={13} />}
                onClick={onCopy}
              >
                {copied ? t('copiedContext') : t('copyContextAction')}
              </Button>
            </div>
          </div>
          <div className={css.quoteNotice} role="note">
            <IconShieldOutlineRegular size={13} />
            <span>{t('externalQuoteNotice')}</span>
          </div>
          <p className={css.descBody}>
            {selectedItem.description.trim() || '（该工作项暂无正文描述）'}
          </p>
        </section>
      ) : (
        <section className={css.card}>
          <h2 className={css.itemTitle}>{t('noWorkItemTitle')}</h2>
          <p className={css.mutedBody}>{t('noWorkItemDesc')}</p>
        </section>
      )}

      <div className={css.headerRow}>
        <h3 className={css.heading}>{t('rightTitle')}</h3>
        <Tag tone="outline">{t('rightPlaceholderBadge')}</Tag>
      </div>
      <p className={css.mutedBody}>{t('rightPlaceholderIntro')}</p>

      <div className={css.placeholderCard}>
        <div className={css.cardHead}>
          <span>{t('rightCardTestsTitle')}</span>
          <Tag tone="neutral">{t('rightPlaceholderBadge')}</Tag>
        </div>
        <p className={css.mutedBody}>{t('rightCardTestsDesc')}</p>
        {repositories.length > 0 ? (
          <div className={css.repoChips}>
            {repositories.map(repo => (
              <span key={repo.id} className={css.repoChip}>{repo.path}</span>
            ))}
          </div>
        ) : null}
      </div>

      <div className={css.placeholderCard}>
        <div className={css.cardHead}>
          <span>{t('rightCardBugsTitle')}</span>
          <Tag tone={bugCount > 0 ? 'warning' : 'neutral'}>{String(bugCount)}</Tag>
        </div>
        <p className={css.mutedBody}>{t('rightCardBugsDesc', { bugs: bugCount })}</p>
      </div>

      <div className={css.placeholderCard}>
        <div className={css.cardHead}>
          <span>{t('rightCardMcpTitle')}</span>
          <span className={css.mcpLine}>
            <StateDot state={snap.mcpTokenConfigured ? 'done' : 'warning'} size={8} />
            <span>{snap.mcpTokenConfigured ? t('mcpConfiguredBadge') : t('mcpMissingBadge')}</span>
          </span>
        </div>
        <p className={css.mutedBody}>
          {snap.mcpTokenConfigured ? t('rightCardMcpReady') : t('rightCardMcpMissing')}
        </p>
        <div className={css.actionRow}>
          <Button variant="outline" size="sm" onClick={() => { store.openSettings('gitee-account') }}>
            {t('navMcpSettings')}
          </Button>
        </div>
      </div>
    </aside>
  )
}
