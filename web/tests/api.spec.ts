import { describe, expect, it, vi } from 'vitest'
import { classifyWorkbenchFailure, createWorkbenchApi } from '../src/client/api.ts'
import { makeJsonResponse } from './fixtures/bridge.ts'

describe('gitee-ent-workbench / Host API', () => {
  it('classifies expired OAuth and invalid MCP credentials for the matching setup flow', async () => {
    expect(classifyWorkbenchFailure(401, 'gitee-oauth-invalid')).toBe('unauthorized')
    expect(classifyWorkbenchFailure(401, 'mcp-token-invalid')).toBe('mcp-token-required')
    expect(classifyWorkbenchFailure(409, 'mcp-token-required')).toBe('mcp-token-required')

    const api = createWorkbenchApi()
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(makeJsonResponse({ error: { code: 'gitee-oauth-invalid', message: 'reauthorize' } }, 401))
      .mockResolvedValueOnce(makeJsonResponse({ error: { code: 'mcp-token-invalid', message: 'replace token' } }, 401))
    vi.stubGlobal('fetch', fetchMock)

    await expect(api.listEnterprises()).rejects.toMatchObject({ code: 'gitee-oauth-invalid', kind: 'unauthorized' })
    await expect(api.listPrograms(11)).rejects.toMatchObject({ code: 'mcp-token-invalid', kind: 'mcp-token-required' })
  })

  it('normalizes project overview counts returned by Host', async () => {
    const fetchMock = vi.fn(async () => makeJsonResponse({
      overview: { issues_count: 114, features_count: 1, tasks_count: 101, bugs_count: 12 },
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(createWorkbenchApi().loadProjectOverview(11, 22)).resolves.toMatchObject({
      totalCount: 114,
      categoryCounts: { requirement: 1, task: 101, bug: 12 },
    })
  })

  it('sends work item search terms to the Gitee-backed paginated endpoint', async () => {
    const fetchMock = vi.fn(async () => makeJsonResponse({
      issues: [],
      page: 1,
      perPage: 20,
      hasMore: false,
      loadedAt: '2026-12-11T05:31:00.000Z',
      cached: false,
    }))
    vi.stubGlobal('fetch', fetchMock)

    await createWorkbenchApi().listIssues(11, 22, { page: 1, search: 'REQ-44' })

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/gitee-ent-workbench/api/enterprises/11/programs/22/issues?page=1&per_page=20&search=REQ-44')
  })

  it('reads and generates the local Gitee SSH public key through the Host API', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(makeJsonResponse({ configured: false, publicKey: null }))
      .mockResolvedValueOnce(makeJsonResponse({ configured: true, publicKey: 'ssh-ed25519 AAAA fixture' }))
    vi.stubGlobal('fetch', fetchMock)

    const api = createWorkbenchApi()
    await expect(api.getSshKey()).resolves.toEqual({ configured: false, publicKey: null })
    await expect(api.generateSshKey()).resolves.toEqual({ configured: true, publicKey: 'ssh-ed25519 AAAA fixture' })

    expect(fetchMock.mock.calls.map(call => [String(call[0]), call[1]?.method])).toEqual([
      ['/gitee-ent-workbench/api/ssh-key', undefined],
      ['/gitee-ent-workbench/api/ssh-key', 'POST'],
    ])
  })

  it('loads work-item detail data through the Host route', async () => {
    const fetchMock = vi.fn(async () => makeJsonResponse({ detail: { id: 44 }, children: [], childrenCount: 0 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(createWorkbenchApi().getWorkItemDetail(11, 44)).resolves.toMatchObject({ detail: { id: 44 } })
    expect(String(fetchMock.mock.calls[0]?.[0]))
      .toBe('/gitee-ent-workbench/api/enterprises/11/issues/44/detail')
  })

  it('loads work-item detail sections through their on-demand Host route', async () => {
    const fetchMock = vi.fn(async () => makeJsonResponse({ section: 'notes', data: { total_count: 0, data: [] }, cached: false }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(createWorkbenchApi().getWorkItemDetailSection(11, 44, 'notes')).resolves.toEqual({ total_count: 0, data: [] })
    expect(String(fetchMock.mock.calls[0]?.[0]))
      .toBe('/gitee-ent-workbench/api/enterprises/11/issues/44/detail/notes')
  })

  it('sends the selected work-item category to the paginated endpoint', async () => {
    const fetchMock = vi.fn(async () => makeJsonResponse({
      issues: { total_count: 12, data: [] },
      page: 1,
      perPage: 20,
      hasMore: false,
      loadedAt: '2026-12-14T03:00:00.000Z',
      cached: false,
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(createWorkbenchApi().listIssues(11, 22, { page: 1, category: 'bug' }))
      .resolves.toMatchObject({ totalCount: 12 })

    await createWorkbenchApi().listIssues(11, 22, { page: 1, category: 'bug', assigneeId: '7', stateIds: ['900'] })

    expect(String(fetchMock.mock.calls[1]?.[0]))
      .toBe('/gitee-ent-workbench/api/enterprises/11/programs/22/issues?page=1&per_page=20&category=bug&assignee_id=7&issue_state_ids=900')
  })

  it('sends enterprise MCP query options through the Host API client', async () => {
    const fetchMock = vi.fn(async () => makeJsonResponse({ issues: { total_count: 0, data: [] }, cached: false }))
    vi.stubGlobal('fetch', fetchMock)

    const api = createWorkbenchApi()
    await api.listEnterpriseIssues(11, { program_id: '22', issue_type_id: '114', page: 2 })
    await api.listIssueTypes(11, { program_id: 22, category: 'bug' })
    await api.listIssueTypeStates(11, 114, { per_page: 50 })
    await api.getUserInfo()
    await api.listEnterpriseMembers(11, { search: 'alice', ident: 'member' })

    expect(fetchMock.mock.calls.map(call => String(call[0]))).toEqual([
      '/gitee-ent-workbench/api/enterprises/issues?enterprise_id=11&program_id=22&issue_type_id=114&page=2',
      '/gitee-ent-workbench/api/issue-types?enterprise_id=11&program_id=22&category=bug',
      '/gitee-ent-workbench/api/enterprises/11/issue-states?issue_type_id=114&per_page=50',
      '/gitee-ent-workbench/api/user',
      '/gitee-ent-workbench/api/enterprises/11/members?search=alice&ident=member',
    ])
  })
})
