import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { createRepositoryCount, createWorkItemCount } from '../src/client/features/sidebar/GiteeMainPanels.tsx'
import { savePersistedState } from '../src/client/storage.ts'
import type { WorkbenchStore } from '../src/client/workbenchStore.ts'
import { makeJsonResponse, makeBridge } from './fixtures/bridge.ts'
import { renderWorkbenchFrame } from './fixtures/WorkbenchFrame.tsx'

const sidebarCss = readFileSync(resolve(import.meta.dirname, '../src/client/features/sidebar/GiteeSidebar.module.css'), 'utf8')

describe('gitee-ent-workbench / sidebar', () => {
  it('hides panel counts while the sidebar is collapsed', () => {
    const snapshot = {
      projectData: {
        repositories: [{ id: 1, name: 'repo', path: 'group/repo', raw: {} }],
        overview: { categoryCounts: { requirement: 2, task: 3, bug: 4 }, raw: {} },
      },
    }
    const store = {
      getSnapshot: () => snapshot,
      subscribe: () => () => {},
    } as unknown as WorkbenchStore

    const RepositoryCount = createRepositoryCount(store)
    const TaskCount = createWorkItemCount(store, 'task')
    const bridge = makeBridge()
    const CountHarness = ({ wide }: { readonly wide: boolean }) => (
      <>
        <RepositoryCount wide={wide} active={false} />
        <TaskCount wide={wide} active={false} bridge={bridge} />
      </>
    )

    const { rerender } = render(<CountHarness wide={false} />)
    expect(document.body.textContent).toBe('')

    rerender(<CountHarness wide={true} />)
    expect(document.body.textContent).toBe('13')
  })

  it('keeps work-item scrolling inside the sidebar workspaces slot', () => {
    expect(sidebarCss).toContain('data-gitee-workbench-sidebar')
  })

  it('orders pinned work-item sessions first and applies archived filters', async () => {
    savePersistedState({
      recentProject: { enterpriseId: 11, enterpriseName: 'Acme Corp', programId: 22, programName: 'Unified Platform' },
      bindings: { '11:22': { enterpriseId: 11, programId: 22, localRootPath: '/Users/dev/unified-platform', workspaceId: 'ws-1', updatedAt: '2026-12-11T05:30:00.000Z' } },
    })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input).replace('http://localhost', '')
      if (url === '/gitee-ent-workbench/api/status') return makeJsonResponse({
        connected: true, user: { id: 1, name: 'Alice' }, oauthExpiresAt: null, mcpTokenConfigured: true,
        oauthClientId: null, oauthSecretConfigured: false,
      })
      if (url === '/gitee-ent-workbench/api/enterprises/11/programs/22') return makeJsonResponse({
        program: { id: 22, name: 'Unified Platform', description: '' }, repositories: [], overview: {}, loadedAt: '2026-12-11T05:30:00.000Z', cached: false,
      })
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/11/programs/22/issues?')) return makeJsonResponse({
        issues: [], page: 1, perPage: 20, hasMore: false, loadedAt: '2026-12-11T05:30:00.000Z', cached: false,
      })
      if (url === '/gitee-ent-workbench/api/enterprises/11/work-item-sessions?program_id=22') return makeJsonResponse({
        bindings: [
          { workItemId: 1, sessionId: 'session-ordinary', summary: { ident: 'TASK-1', title: 'Ordinary', category: 'task', typeLabel: '任务', stateName: '待处理' } },
          { workItemId: 2, sessionId: 'session-pinned', summary: { ident: 'TASK-2', title: 'Pinned', category: 'task', typeLabel: '任务', stateName: '待处理' } },
          { workItemId: 3, sessionId: 'session-archived', summary: { ident: 'TASK-3', title: 'Archived', category: 'task', typeLabel: '任务', stateName: '待处理' } },
        ],
      })
      if (url.startsWith('/gitee-ent-workbench/api/enterprises/issues?')) return makeJsonResponse({ issues: [], cached: false })
      if (url.startsWith('/gitee-ent-workbench/api/issue-types?')) return makeJsonResponse({ types: [], cached: false })
      throw new Error(`Unexpected fetch: ${url}`)
    }))
    const sessions = {
      phase: 'ready', ids: ['session-ordinary', 'session-pinned', 'session-archived'],
      byId: Object.fromEntries(['session-ordinary', 'session-pinned', 'session-archived'].map(id => [id, {
        id, title: id, displayTitle: id, blank: false, updatedAt: 1, running: false, retainedBy: { mainView: 0 },
      }])), current: undefined,
    } as unknown as SessionListState
    const workspaces = {
      phase: 'ready', items: [], order: [], pinnedSessionIds: ['session-pinned'], archivedSessionIds: ['session-archived'],
    } as unknown as WorkspaceSnapshot
    const bridge = makeBridge()
    renderWorkbenchFrame(bridge, { sessions, workspaces })

    const cards = await screen.findAllByRole('button').then(buttons => buttons.filter(button => button.className.includes('workItemCard')))
    expect(cards.map(card => card.textContent)).toEqual([
      expect.stringContaining('Pinned'),
      expect.stringContaining('Ordinary'),
    ])
    fireEvent.click(screen.getByRole('button', { name: '视图选项' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '全部对话（显示已归档）' }))
    expect(await screen.findByText('TASK-3')).toBeTruthy()
    expect(screen.getByText('session-archived')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '视图选项' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '仅显示已归档' }))
    expect(await screen.findByText('TASK-3')).toBeTruthy()
    expect(screen.getByText('session-archived')).toBeTruthy()
    expect(screen.queryByText(/TASK-1 · session-ordinary/)).toBeNull()
  })
})
