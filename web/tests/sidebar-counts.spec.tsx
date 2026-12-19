import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createWorkbenchApi } from '../src/client/api.ts'
import { createWorkItemCount } from '../src/client/features/sidebar/GiteeMainPanels.tsx'
import { normalizeIssuePage, normalizeProjectOverview } from '../src/client/normalize.ts'
import type { IssuePageSnapshot } from '../src/client/types.ts'
import type { WorkbenchBridge } from '../src/client/workbenchStore.ts'
import { makeJsonResponse } from './fixtures/bridge.ts'
import { createComposerStore } from './fixtures/composer.ts'

const page = { issues: [], page: 1, perPage: 20, hasMore: false, loadedAt: '', cached: false }

/** 通过真实项目恢复和分类切换入口驱动侧栏，模拟不同项目的概览和分页响应。 */
function project(overview: unknown, id = 22) {
  return {
    program: { id, name: 'Platform', raw: {} }, repositories: [], loadedAt: '', cached: false,
    overview: normalizeProjectOverview(overview),
  }
}

describe('gitee-ent-workbench / sidebar category totals', () => {
  it('keeps zero and valid partial counts, including wrapped data', () => {
    expect(normalizeProjectOverview({ features_count: 0, bugs_count: '9' }).categoryCounts)
      .toEqual({ requirement: 0, bug: 9 })
    expect(normalizeProjectOverview({ data: { tasks_count: '42', issues_count: 42, features_count: -1, bugs_count: 0.5 } }))
      .toEqual({ totalCount: 42, categoryCounts: { task: 42 }, raw: expect.any(Object) })
    expect(normalizeProjectOverview({ bugs_count: null }).categoryCounts).toBeUndefined()
  })

  it('distinguishes a complete empty page from an unknown or incomplete total', () => {
    expect(normalizeIssuePage(page).totalCount).toBe(0)
    expect(normalizeIssuePage({ ...page, issues: [{ id: 1 }] }).totalCount).toBe(1)
    expect(normalizeIssuePage({ ...page, issues: { total_count: 15 } }).totalCount).toBe(15)
    expect(normalizeIssuePage({ ...page, issues: {} }).totalCount).toBeUndefined()
    expect(normalizeIssuePage({ ...page, hasMore: true, issues: [{ id: 1 }] }).totalCount).toBeUndefined()
  })

  it('fetches only the missing category when expanded and keeps explicit zero', async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL) => makeJsonResponse({ ...page, issues: { data: [], total_count: '17' } }))
    vi.stubGlobal('fetch', fetchMock)
    const api = createWorkbenchApi()
    const { store, bridge } = await createComposerStore({
      loadProject: async () => project({ features_count: 0, tasks_count: null, bugs_count: 4 }),
      listIssues: async (enterprise, program, options) => options?.category ? api.listIssues(enterprise, program, options) : page,
    })
    const Requirement = createWorkItemCount(store, 'requirement')
    const Task = createWorkItemCount(store, 'task')
    const Bug = createWorkItemCount(store, 'bug')
    const counts = (wide: boolean) => <>
      <Requirement wide={wide} active={false} bridge={bridge} />
      <Task wide={wide} active bridge={bridge} />
      <Bug wide={wide} active={false} bridge={bridge} />
    </>
    const { rerender, container } = render(counts(false))
    expect(container.textContent).toBe('')
    expect(fetchMock).not.toHaveBeenCalled()
    rerender(counts(true))
    expect(screen.getByText('0')).toBeTruthy()
    expect(screen.getByText('4')).toBeTruthy()
    expect(await screen.findByText('17')).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/gitee-ent-workbench/api/enterprises/11/programs/22/issues?page=1&per_page=1&category=task')
  })

  it('uses the unfiltered total even after filtering, and reuses it on remount', async () => {
    const listIssues = vi.fn<WorkbenchBridge['api']['listIssues']>(async (_, __, options) => ({
      ...page, totalCount: options?.assigneeId ? 1 : 28,
    }))
    const { store, bridge } = await createComposerStore({ listIssues })
    store.setCategoryFilter('task')
    await vi.waitFor(() => expect(store.getSnapshot().issuePage?.totalCount).toBe(28))
    store.setAssigneeFilter('7')
    await vi.waitFor(() => expect(store.getSnapshot().issuePage?.totalCount).toBe(1))
    listIssues.mockClear()
    const Task = createWorkItemCount(store, 'task')
    const row = <Task wide active bridge={bridge} />
    render(row).unmount()
    render(row)
    expect(screen.getByText('28')).toBeTruthy()
    expect(listIssues).not.toHaveBeenCalled()
  })

  it('ignores a late count after switching projects, even when the new request fails', async () => {
    const pending = Promise.withResolvers<IssuePageSnapshot>()
    const { store, bridge } = await createComposerStore({
      loadProject: async (_, id) => project({ bugs_count: id }, id),
      listIssues: async (_, id, options) => {
        if (!options?.category) return page
        if (id === 22) return pending.promise
        throw new Error('offline')
      },
    })
    const Task = createWorkItemCount(store, 'task')
    const Bug = createWorkItemCount(store, 'bug')
    const { container } = render(<><Task wide active bridge={bridge} /><Bug wide active={false} bridge={bridge} /></>)
    expect(container.textContent).toBe('22')
    await act(async () => {
      await store.chooseProgram({ id: 33, name: 'Second', raw: {} })
      await store.bindDirectory('/tmp/second')
    })
    await act(async () => { pending.resolve({ ...page, totalCount: 55 }) })
    expect(container.textContent).toBe('33')
  })

  it('merges a partial refresh with the latest unfiltered list total', async () => {
    const { store } = await createComposerStore({
      loadProject: async () => project({ issues_count: 10, features_count: 2, tasks_count: 3, bugs_count: 5 }),
      loadProjectOverview: async () => normalizeProjectOverview({ bugs_count: 4 }),
      listIssues: async () => ({ ...page, totalCount: 4 }),
    })
    store.setCategoryFilter('task')
    await vi.waitFor(() => expect(store.getSnapshot().projectData?.overview).toMatchObject({
      totalCount: 10, categoryCounts: { requirement: 2, task: 4, bug: 4 },
    }))
  })
})
