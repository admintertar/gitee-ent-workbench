import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { boot, authorize, requestJson } from './fixtures/host.ts'
import { MCP_TOKEN, OAUTH_TOKEN, jsonResponse } from './fixtures/gitee.ts'
import { deferred } from './fixtures/deferred.ts'

describe('Gitee Enterprise workbench Host', () => {
  it('registers the MCP Server with a credential template and owns its routes for the plugin lifetime', async () => {
    const fixture = await boot()
    const entry = fixture.managerEntries.get('gitee-ent-workbench')
    expect(entry).toMatchObject({
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@gitee/mcp-gitee-ent'],
      cwd: tmpdir(),
      env: { GITEE_ENT_MCP_ACCESS_TOKEN: '${credential:GITEE_ENT_MCP_ACCESS_TOKEN}' },
      toolLoading: 'on-demand',
    })
    try {
      expect(fixture.credentials.values.size).toBe(0)
    } finally {
      await fixture.context.fiber.dispose()
    }
      expect(fixture.managerEntries.has('gitee-ent-workbench')).toBe(false)
  })

  it('authorizes, saves the MCP token without returning it, and reloads project data on every request', async () => {
    const fixture = await boot()
    try {
      const status = await requestJson<{ connected: boolean; user: unknown; oauthExpiresAt: string | null; mcpTokenConfigured: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/status`,
      )
      expect(status.value).toEqual({
        connected: false,
        user: null,
        oauthExpiresAt: null,
        mcpTokenConfigured: false,
        oauthClientId: null,
        oauthSecretConfigured: false,
        desktop: false,
        oauthRedirectUri: `${fixture.callbackOrigin}/gitee-ent-workbench/oauth/callback`,
        oauthResult: null,
      })
      expect(status.response.headers.get('cache-control')).toBe('no-store')

      const sessionCookie = await authorize(fixture)
      const connected = await requestJson<{ connected: boolean; user: { login: string; avatarUrl: string | null }; oauthExpiresAt: string; mcpTokenConfigured: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/status`, { headers: { cookie: sessionCookie } },
      )
      expect(connected.value).toEqual({
        connected: true,
        user: {
          id: 7,
          login: 'workbench-user',
          name: 'Workbench User',
          avatarUrl: 'https://gitee.com/assets/avatar-fixture.png',
        },
        oauthExpiresAt: expect.any(String),
        mcpTokenConfigured: false,
        oauthClientId: 'client-id-fixture',
        oauthSecretConfigured: true,
        desktop: false,
        oauthRedirectUri: `${fixture.callbackOrigin}/gitee-ent-workbench/oauth/callback`,
        oauthResult: null,
      })

      const saved = await requestJson<{ configured: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/mcp-credential`,
        {
          method: 'POST',
          headers: { cookie: sessionCookie, 'content-type': 'application/json' },
          body: JSON.stringify({ token: MCP_TOKEN }),
        },
      )
      expect(saved.value).toEqual({ configured: true })
      expect(JSON.stringify(saved.value)).not.toContain(MCP_TOKEN)
      expect(fixture.credentials.values.get('GITEE_ENT_MCP_ACCESS_TOKEN')).toBe(MCP_TOKEN)

      const generatedKey = await requestJson<{ configured: boolean; publicKey: string }>(
        `${fixture.origin}/gitee-ent-workbench/api/ssh-key`, {
          method: 'POST',
          headers: { cookie: sessionCookie, 'content-type': 'application/json' },
          body: JSON.stringify({}),
        },
      )
      expect(generatedKey.value).toMatchObject({ configured: true, publicKey: expect.stringMatching(/^ssh-ed25519 /u) })
      expect(JSON.stringify(generatedKey.value)).not.toContain('PRIVATE KEY')
      const storedSshKey = fixture.credentials.records.get('gitee-ent-workbench/ssh-key')
      expect(JSON.stringify(storedSshKey)).toContain('PRIVATE KEY')
      const fetchedKey = await requestJson<{ configured: boolean; publicKey: string | null }>(
        `${fixture.origin}/gitee-ent-workbench/api/ssh-key`, { headers: { cookie: sessionCookie } },
      )
      expect(fetchedKey.value).toEqual({ configured: true, publicKey: generatedKey.value.publicKey })
      expect(JSON.stringify(fetchedKey.value)).not.toContain('PRIVATE KEY')
      const repeatedKey = await requestJson<{ publicKey: string }>(
        `${fixture.origin}/gitee-ent-workbench/api/ssh-key`, {
          method: 'POST',
          headers: { cookie: sessionCookie, 'content-type': 'application/json' },
          body: JSON.stringify({}),
        },
      )
      expect(repeatedKey.value.publicKey).toBe(generatedKey.value.publicKey)

      const enterprises = await requestJson<{ enterprises: Array<{ id: number }> }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises`, { headers: { cookie: sessionCookie } },
      )
      expect(enterprises.value.enterprises).toEqual([{ id: 11, name: 'Example Enterprise' }])
      expect(JSON.stringify(enterprises.value)).not.toContain(OAUTH_TOKEN)

      const programs = await requestJson<{ programs: Array<{ id: number }> }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs`, { headers: { cookie: sessionCookie } },
      )
      expect(programs.value.programs).toEqual([{ id: 22, name: 'Example Program' }])

      const projectUrl = `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs/22`
      const firstLoad = await requestJson<{ program: { id: number }; repositories: Array<{ id: number }>; overview: { issues_count: number }; cached: boolean }>(
        projectUrl, { headers: { cookie: sessionCookie } },
      )
      expect(firstLoad.value).toMatchObject({
        program: { id: 22 },
        repositories: [{ id: 33, path: 'frontend' }],
        overview: { issues_count: 114 },
        cached: false,
      })
      const projectFetchCount = fixture.requests.filter(record => record.url.pathname.includes('/programs/22')).length
      const overviewLoad = await requestJson<{ overview: { issues_count: number } }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs/22/overview`,
        { headers: { cookie: sessionCookie } },
      )
      expect(overviewLoad.value.overview.issues_count).toBe(114)
      expect(fixture.requests.findLast(record => record.url.pathname.endsWith('/overview'))?.init.headers)
        .toMatchObject({ Authorization: `Bearer ${MCP_TOKEN}`, 'User-Agent': 'mcp-gitee-ent workbench' })
      const repeatedProject = await requestJson<{ cached: boolean }>(projectUrl, { headers: { cookie: sessionCookie } })
      expect(repeatedProject.value.cached).toBe(false)
      expect(fixture.requests.filter(record => record.url.pathname.includes('/programs/22'))).toHaveLength(projectFetchCount + 4)

      const issueUrl = `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs/22/issues?page=1&per_page=20`
      const issueList = await requestJson<{
        issues: Array<{ ident: string }>
        cached: boolean
        page: number
        hasMore: boolean
      }>(
        issueUrl, { headers: { cookie: sessionCookie } },
      )
      expect(issueList.value).toMatchObject({
        issues: [{ ident: 'REQ-44' }],
        cached: false,
        page: 1,
        hasMore: false,
      })

      await requestJson(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs/22/issues?page=1&per_page=20&assignee_id=7&issue_state_ids=900`,
        { headers: { cookie: sessionCookie } },
      )
      const filteredProgramIssueQuery = fixture.requests.findLast(record => record.url.pathname === '/enterprises/11/programs/22/issues')?.url.searchParams
      expect(filteredProgramIssueQuery?.get('assignee_id')).toBe('7')
      expect(filteredProgramIssueQuery?.get('issue_state_ids')).toBe('900')

      const mcpIssueList = await requestJson<{ issues: { total_count: number }; cached: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises/issues?enterprise_id=11&program_id=22&state=open&issue_type_id=114&issue_state_ids=900&assignee_id=7&page=2&per_page=10&ignored=value`,
        { headers: { cookie: sessionCookie } },
      )
      expect(mcpIssueList.value).toEqual({ issues: { total_count: 1, data: [{ id: 44, issue_type: { id: 114, title: '缺陷' } }] }, cached: false })
      const forwardedIssueQuery = fixture.requests.findLast(record => record.url.pathname === '/enterprises/11/issues')?.url.searchParams
      expect(forwardedIssueQuery?.get('program_id')).toBe('22')
      expect(forwardedIssueQuery?.get('issue_state_ids')).toBe('900')
      expect(forwardedIssueQuery?.get('page')).toBe('2')
      expect(forwardedIssueQuery?.has('ignored')).toBe(false)
      expect(forwardedIssueQuery?.get('show_scrum_sprints')).toBe('true')

      const types = await requestJson<{ types: { data: Array<{ id: number }> } }>(
        `${fixture.origin}/gitee-ent-workbench/api/issue-types?enterprise_id=11&program_id=22&category=bug`,
        { headers: { cookie: sessionCookie } },
      )
      expect(types.value.types.data[0]?.id).toBe(114)
      expect(fixture.requests.findLast(record => record.url.pathname === '/enterprises/11/issue_types/enterprise_issue_types')?.url.searchParams.get('category')).toBe('bug')

      const states = await requestJson<{ states: { data: Array<{ id: number }> } }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/issue-states?issue_type_id=114&page=1`,
        { headers: { cookie: sessionCookie } },
      )
      expect(states.value.states.data[0]?.id).toBe(900)
      expect(fixture.requests.some(record => record.url.pathname === '/enterprises/11/issue_types/114/issue_states')).toBe(true)

      const workItemDetail = await requestJson<{
        detail: { ident: string; description: string }
        children: Array<{ id: number; parent_id: number }>
        childrenCount: number
      }>(`${fixture.origin}/gitee-ent-workbench/api/enterprises/11/issues/44/detail`, { headers: { cookie: sessionCookie } })
      expect(workItemDetail.value).toMatchObject({
        detail: { ident: 'BUG-44', description: 'Detailed issue body' },
        children: [{ id: 45, parent_id: 44 }],
        childrenCount: 1,
        cached: false,
      })
      const initialDetailRequests = fixture.requests.filter(record =>
        record.url.pathname === '/enterprises/11/issues/44'
          || record.url.pathname === '/enterprises/11/issues' && record.url.searchParams.get('parent_id') === '44')
      expect(initialDetailRequests).toHaveLength(2)
      expect(fixture.requests.some(record => record.url.pathname === '/enterprises/11/issues/44' && record.url.searchParams.get('qt') === 'id')).toBe(true)
      expect(fixture.requests.some(record => record.url.pathname === '/enterprises/11/issues'
        && record.url.searchParams.get('parent_id') === '44'
        && record.url.searchParams.get('per_page') === '100')).toBe(true)

      const detailSections = [
        { section: 'related', data: { total_count: 1, data: [{ id: 46, ident: 'TASK-46', title: 'Related issue' }] }, upstreamPath: '/enterprises/11/issues/44/link_issues' },
        { section: 'reviews', data: [{ id: 47, title: 'Fix issue #44', html_url: 'https://gitee.com/example/pulls/47' }], upstreamPath: '/enterprises/11/issues/44/link_pull_request' },
        { section: 'attachments', data: [{ id: 48, name: 'design.png', download_url: 'https://gitee.com/attach/design.png' }], upstreamPath: '/enterprises/11/issues/44/attach_files' },
        { section: 'notes', data: { total_count: 1, data: [{ id: 49, content: 'Comment' }] }, upstreamPath: '/enterprises/11/issues/44/notes' },
        { section: 'logs', data: [{ id: 50, content: 'Updated status' }], upstreamPath: '/enterprises/11/issues/44/operate_logs' },
      ] as const
      for (const { section, data, upstreamPath } of detailSections) {
        const detailSection = await requestJson<{ section: string; data: unknown; cached: boolean }>(
          `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/issues/44/detail/${section}`,
          { headers: { cookie: sessionCookie } },
        )
        expect(detailSection.response.status).toBe(200)
        expect(detailSection.value).toEqual({ section, data, cached: false })
        expect(fixture.requests.some(record => record.url.pathname === upstreamPath)).toBe(true)
      }
      const invalidDetailSection = await requestJson<{ error: { code: string } }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/issues/44/detail/tests`,
        { headers: { cookie: sessionCookie } },
      )
      expect(invalidDetailSection.response.status).toBe(404)
      expect(invalidDetailSection.value.error.code).toBe('not-found')

      const currentUser = await requestJson<{ user: { id: number } }>(
        `${fixture.origin}/gitee-ent-workbench/api/user`, { headers: { cookie: sessionCookie } },
      )
      expect(currentUser.value.user.id).toBe(7)

      const members = await requestJson<{ members: { data: Array<{ id: number }> } }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/members?search=alice&ident=member&page=2`,
        { headers: { cookie: sessionCookie } },
      )
      expect(members.value.members.data[0]?.id).toBe(7)
      const forwardedMemberQuery = fixture.requests.findLast(record => record.url.pathname === '/enterprises/11/members')?.url.searchParams
      expect(forwardedMemberQuery?.get('search')).toBe('alice')
      expect(forwardedMemberQuery?.get('ident')).toBe('member')
      expect(JSON.stringify([mcpIssueList.value, types.value, states.value, currentUser.value, members.value])).not.toContain(MCP_TOKEN)
      const searchedIssues = await requestJson<{ issues: Array<{ ident: string }>; hasMore: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs/22/issues?page=1&per_page=20&search=REQ-44`,
        { headers: { cookie: sessionCookie } },
      )
      expect(searchedIssues.value).toMatchObject({ issues: [{ ident: 'REQ-44' }], hasMore: false })
      expect(fixture.requests.findLast(record => record.url.pathname.endsWith('/issues')
        && !record.url.searchParams.has('issue_type_id')
        && record.url.searchParams.get('search') === 'REQ-44')).toBeDefined()
      const repeatedIssues = await requestJson<{ cached: boolean }>(issueUrl, { headers: { cookie: sessionCookie } })
      expect(repeatedIssues.value.cached).toBe(false)

      const bugIssues = await requestJson<{
        issues: { total_count: number; data: Array<{ ident: string }> }
        perPage: number
        hasMore: boolean
      }>(`${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs/22/issues?page=1&per_page=20&category=bug`, {
        headers: { cookie: sessionCookie },
      })
      expect(bugIssues.value.issues.total_count).toBe(12)
      expect(bugIssues.value.issues.data.map(issue => issue.ident)).toEqual([
        'BUG-1400', 'BUG-1401', 'BUG-1402', 'BUG-1403', 'BUG-1404', 'BUG-1405',
        'BUG-1406', 'BUG-1407', 'BUG-1408', 'BUG-1409', 'BUG-1410', 'BUG-1411',
      ])
      expect(bugIssues.value).toMatchObject({ perPage: 20, hasMore: false })
      expect(fixture.requests.find(record => record.url.pathname.endsWith('/issues')
        && record.url.searchParams.get('issue_type_category') === 'bug'
        && record.url.searchParams.get('page') === '1'
        && record.url.searchParams.get('per_page') === '20')).toBeDefined()

      fixture.upstream.issueHandler = async () => jsonResponse({
        total_count: 41,
        data: [{ id: 45, ident: 'TASK-45', title: 'Paginated task' }],
      })
      const countedIssues = await requestJson<{
        issues: { total_count: number; data: Array<{ ident: string }> }
        perPage: number
        hasMore: boolean
      }>(`${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs/22/issues?page=1&per_page=20&search=COUNT`, {
        headers: { cookie: sessionCookie },
      })
      expect(countedIssues.value).toMatchObject({
        issues: { total_count: 41, data: [{ ident: 'TASK-45' }] },
        perPage: 20,
        hasMore: true,
      })

      const deleted = await requestJson<{ configured: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/mcp-credential`,
        { method: 'DELETE', headers: { cookie: sessionCookie } },
      )
      expect(deleted.value).toEqual({ configured: false })
      expect(fixture.credentials.values.has('GITEE_ENT_MCP_ACCESS_TOKEN')).toBe(false)
      const cacheCountBeforeRotation = fixture.requests.filter(record => record.url.pathname === '/enterprises/11/programs/22/projects').length
      await fixture.credentials.provider.set('GITEE_ENT_MCP_ACCESS_TOKEN', `${MCP_TOKEN}-rotated`)
      fixture.context.emit('credentials/reference-updated', 'GITEE_ENT_MCP_ACCESS_TOKEN' as never)
      const afterCredentialRotation = await requestJson<{ cached: boolean }>(
        projectUrl, { headers: { cookie: sessionCookie } },
      )
      expect(afterCredentialRotation.value.cached).toBe(false)
      expect(fixture.requests.filter(record => record.url.pathname === '/enterprises/11/programs/22/projects'))
        .toHaveLength(cacheCountBeforeRotation + 1)

      const logout = await requestJson<{ ok: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/oauth/logout`,
        { method: 'POST', headers: { cookie: sessionCookie } },
      )
      expect(logout.value).toEqual({ ok: true })
      expect(logout.response.headers.get('set-cookie')).toContain('Max-Age=0')
      const signedOut = await requestJson<{ connected: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/status`, { headers: { cookie: sessionCookie } },
      )
      expect(signedOut.value.connected).toBe(false)
    } finally {
      await fixture.context.fiber.dispose()
    }
  })

  it('returns each completed project and issue request without reusing cached data', async () => {
    const fixture = await boot()
    try {
      const sessionCookie = await authorize(fixture)
      await fixture.credentials.provider.set('GITEE_ENT_MCP_ACCESS_TOKEN', MCP_TOKEN)
      const headers = { cookie: sessionCookie }

      const firstProgramStarted = deferred<void>()
      const firstProgramResponse = deferred<Response>()
      fixture.upstream.programHandler = (call) => {
        if (call === 1) {
          firstProgramStarted.resolve()
          return firstProgramResponse.promise
        }
        return Promise.resolve(jsonResponse({ id: 22, name: 'Refreshed Program' }))
      }

      const projectUrl = `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs/22`
      const olderProjectLoad = requestJson<{ program: { name: string }; cached: boolean }>(projectUrl, { headers })
      await firstProgramStarted.promise
      const refreshedProject = await requestJson<{ program: { name: string }; cached: boolean }>(
        `${projectUrl}?refresh=true`, { headers },
      )
      expect(refreshedProject.value.program.name).toBe('Refreshed Program')

      firstProgramResponse.resolve(jsonResponse({ id: 22, name: 'Older Program' }))
      const lateProjectResponse = await olderProjectLoad
      expect(lateProjectResponse.value).toMatchObject({ program: { name: 'Older Program' }, cached: false })
      const repeatedProject = await requestJson<{ program: { name: string }; cached: boolean }>(projectUrl, { headers })
      expect(repeatedProject.value).toMatchObject({ program: { name: 'Refreshed Program' }, cached: false })
      expect(fixture.upstream.programCalls).toBe(3)

      const firstIssueStarted = deferred<void>()
      const firstIssueResponse = deferred<Response>()
      fixture.upstream.issueHandler = (call) => {
        if (call === 1) {
          firstIssueStarted.resolve()
          return firstIssueResponse.promise
        }
        return Promise.resolve(jsonResponse([{ id: 45, ident: 'REQ-45', title: 'Refreshed requirement' }]))
      }

      const issueUrl = `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/programs/22/issues?page=1&per_page=20`
      const olderIssueLoad = requestJson<{ issues: Array<{ title: string }>; cached: boolean }>(issueUrl, { headers })
      await firstIssueStarted.promise
      const refreshedIssues = await requestJson<{ issues: Array<{ title: string }>; cached: boolean }>(
        `${issueUrl}&refresh=true`, { headers },
      )
      expect(refreshedIssues.value.issues[0]?.title).toBe('Refreshed requirement')

      firstIssueResponse.resolve(jsonResponse([{ id: 44, ident: 'REQ-44', title: 'Older requirement' }]))
      const lateIssueResponse = await olderIssueLoad
      expect(lateIssueResponse.value).toMatchObject({ issues: [{ title: 'Older requirement' }], cached: false })
      const repeatedIssues = await requestJson<{ issues: Array<{ title: string }>; cached: boolean }>(issueUrl, { headers })
      expect(repeatedIssues.value).toMatchObject({ issues: [{ title: 'Refreshed requirement' }], cached: false })
      expect(fixture.upstream.issueCalls).toBe(3)
    } finally {
      await fixture.context.fiber.dispose()
    }
  })
})
