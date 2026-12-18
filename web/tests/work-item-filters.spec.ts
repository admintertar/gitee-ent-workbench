import { describe, expect, it, vi } from 'vitest'
import { savePersistedState } from '../src/client/storage.ts'
import { AUTO_REFRESH_INTERVAL_MS, createWorkbenchStore, type WorkbenchBridge } from '../src/client/workbenchStore.ts'
import { makeJsonResponse, makeBridge } from './fixtures/bridge.ts'
import { createComposerStore } from './fixtures/composer.ts'

describe('gitee-ent-workbench / work-item filters', () => {
  it('loads all enterprise members for filters and reuses the result for later renders', async () => {
    const members = Array.from({ length: 150 }, (_, index) => ({ id: index + 1, username: 'member-' + (index + 1) }))
    const memberPages = vi.fn(async (_enterpriseId: number, options?: { page?: number; per_page?: number }) => {
      const page = options?.page ?? 1
      const start = (page - 1) * 100
      return { members: { total_count: members.length, data: members.slice(start, start + 100) }, cached: false }
    })
    const { store } = await createComposerStore({ listEnterpriseMembers: memberPages })

    await vi.waitFor(() => { expect(store.getSnapshot().workItemFilterLoading).toBe(false) })
    expect(memberPages.mock.calls.map(([, options]) => options?.page)).toEqual([1, 2])
    expect(store.getSnapshot().workItemFilters.assignees).toHaveLength(150)

    await store.loadWorkItemFilterData()
    expect(memberPages).toHaveBeenCalledTimes(2)
  })

  it('follows total_count through short member pages and stops when the endpoint returns no records', async () => {
    const memberPages = vi.fn<WorkbenchBridge['api']['listEnterpriseMembers']>()
      .mockResolvedValueOnce({ members: { total_count: 150, data: Array.from({ length: 60 }, (_, id) => ({ id: id + 1, username: 'first-' + id })) }, cached: false })
      .mockResolvedValueOnce({ members: { total_count: 150, data: Array.from({ length: 60 }, (_, id) => ({ id: id + 61, username: 'second-' + id })) }, cached: false })
      .mockResolvedValueOnce({ members: { total_count: 150, data: [] }, cached: false })
    const { store } = await createComposerStore({ listEnterpriseMembers: memberPages })

    await vi.waitFor(() => { expect(store.getSnapshot().workItemFilterLoading).toBe(false) })
    expect(memberPages.mock.calls.map(([, options]) => options?.page)).toEqual([1, 2, 3])
    expect(store.getSnapshot().workItemFilters.assignees).toHaveLength(120)
  })

  it('keeps state filters available when member loading fails and retries only on request', async () => {
    const memberPages = vi.fn<WorkbenchBridge['api']['listEnterpriseMembers']>().mockRejectedValue(new Error('Member permission denied'))
    const issueTypes = vi.fn<WorkbenchBridge['api']['listIssueTypes']>().mockResolvedValue({
      types: [{ id: 114, category: 'bug', title: 'Defect' }], cached: false,
    })
    const issueStates = vi.fn<WorkbenchBridge['api']['listIssueTypeStates']>().mockResolvedValue({
      states: [{ id: 900, title: 'Open' }], cached: false,
    })
    const { store } = await createComposerStore({
      listEnterpriseMembers: memberPages,
      listIssueTypes: issueTypes,
      listIssueTypeStates: issueStates,
    })

    await vi.waitFor(() => { expect(store.getSnapshot().workItemFilterError?.message).toBe('Member permission denied') })
    expect(store.getSnapshot().workItemFilters.statesByCategory.bug).toEqual([{ id: '900', name: 'Open' }])
    expect(store.getSnapshot().error).toBeUndefined()

    await store.loadWorkItemFilterData()
    expect(memberPages).toHaveBeenCalledTimes(1)
    expect(issueTypes).toHaveBeenCalledTimes(1)

    memberPages.mockResolvedValue({ members: [{ id: 7, username: 'alice' }], cached: false })
    await store.retryWorkItemFilterData()
    expect(memberPages).toHaveBeenCalledTimes(2)
    expect(store.getSnapshot().workItemFilterError).toBeUndefined()
    expect(store.getSnapshot().workItemFilters.assignees).toEqual([{ id: '7', name: 'alice' }])
  })

  it('keeps assignee and state filters on five-minute project refreshes', async () => {
    vi.useFakeTimers()
    savePersistedState({
      recentProject: { enterpriseId: 11, enterpriseName: 'Acme Corp', programId: 22, programName: 'Unified Platform' },
      bindings: { '11:22': { enterpriseId: 11, programId: 22, localRootPath: '/Users/dev/unified-platform', workspaceId: 'ws-1', updatedAt: '2026-12-11T05:00:00.000Z' } },
    })
    const issueQueries: URL[] = []
    let filteredIssue = {
      id: 3, ident: 'TASK-ME', title: 'My filtered task', assignee: { id: 7 },
      issue_type: { category: 'task', title: '任务' }, issue_state: { id: 900, title: '处理中' },
    }
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/gitee-ent-workbench/api/status') return makeJsonResponse({ connected: true, user: { id: 7, name: 'Alice' }, mcpTokenConfigured: true })
      if (url.pathname === '/gitee-ent-workbench/api/enterprises/11/programs/22') return makeJsonResponse({
        program: { id: 22, name: 'Unified Platform' }, repositories: [], overview: {}, loadedAt: '2026-12-11T05:00:00.000Z', cached: false,
      })
      if (url.pathname === '/gitee-ent-workbench/api/enterprises/11/work-item-sessions') return makeJsonResponse({ bindings: [] })
      if (url.pathname === '/gitee-ent-workbench/api/enterprises/11/programs/22/issues') {
        issueQueries.push(url)
        const filtered = url.searchParams.get('assignee_id') === '7' && url.searchParams.get('issue_state_ids') === '900'
        return makeJsonResponse({ issues: filtered ? [filteredIssue] : [], page: 1, perPage: 20, hasMore: false, loadedAt: '2026-12-16T00:00:00.000Z', cached: false })
      }
      if (url.pathname === '/gitee-ent-workbench/api/enterprises/11/members') return makeJsonResponse({ members: [] })
      if (url.pathname === '/gitee-ent-workbench/api/issue-types') return makeJsonResponse({ types: [] })
      throw new Error('Unexpected fetch: ' + url.pathname + url.search)
    })
    vi.stubGlobal('fetch', fetchMock)
    const store = createWorkbenchStore(makeBridge())
    try {
      await store.bootstrap()
      store.setAssigneeFilter('7')
      await vi.waitFor(() => { expect(store.getSnapshot().issuePage?.issues).toEqual([]) })
      expect(issueQueries.at(-1)?.searchParams.get('assignee_id')).toBe('7')
      store.setStateFilter('900')
      await vi.waitFor(() => {
        expect(store.getSnapshot().issuePage?.issues).toMatchObject([{ ident: 'TASK-ME', title: 'My filtered task' }])
      })

      const requestsBeforeRefresh = issueQueries.length
      filteredIssue = { ...filteredIssue, id: 4, ident: 'TASK-NEW', title: 'Newly assigned task' }
      await vi.advanceTimersByTimeAsync(AUTO_REFRESH_INTERVAL_MS)

      expect(issueQueries).toHaveLength(requestsBeforeRefresh + 1)
      const refreshedQuery = issueQueries[requestsBeforeRefresh]
      expect(refreshedQuery?.searchParams.get('assignee_id')).toBe('7')
      expect(refreshedQuery?.searchParams.get('issue_state_ids')).toBe('900')
      const refreshedIssues = [{ ident: 'TASK-NEW', title: 'Newly assigned task', assigneeId: 7, stateId: 900 }]
      await vi.waitFor(() => {
        expect(store.getSnapshot()).toMatchObject({
          assigneeFilter: '7', stateFilter: '900', issuePage: { issues: refreshedIssues },
        })
      })

      await store.searchIssues('')
      expect(issueQueries).toHaveLength(requestsBeforeRefresh + 1)
      expect(store.getSnapshot().issuePage?.issues).toMatchObject(refreshedIssues)
    } finally {
      store.dispose()
    }
  })
})
