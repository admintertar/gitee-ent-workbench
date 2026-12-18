import { expect, vi } from 'vitest'

export interface RequestRecord {
  readonly url: URL
  readonly init: RequestInit
}

export const MCP_TOKEN = 'fixture-mcp-token-never-return-this'
export const OAUTH_TOKEN = 'fixture-oauth-token-never-return-this'
export const OAUTH_REFRESH_TOKEN = 'fixture-refresh-token-never-return-this'
export const REFRESHED_OAUTH_TOKEN = 'fixture-refreshed-oauth-token'

export function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
}

/** 每个 Host 独立记录上游请求，并允许测试控制响应顺序和错误状态。 */
export function mockGitee() {
  const requests: RequestRecord[] = []
  const upstream = {
    oauthStatus: undefined as number | undefined,
    mcpStatus: undefined as number | undefined,
    programCalls: 0,
    issueCalls: 0,
    programHandler: undefined as ((call: number) => Promise<Response>) | undefined,
    issueHandler: undefined as ((call: number) => Promise<Response>) | undefined,
  }

  vi.stubGlobal('fetch', vi.fn(async (input: URL | RequestInfo, init: RequestInit = {}) => {
    const url = new URL(String(input))
    requests.push({ url, init })

    if (url.pathname === '/oauth/token') {
      if (url.searchParams.get('grant_type') === 'refresh_token') {
        return jsonResponse({
          access_token: REFRESHED_OAUTH_TOKEN,
          refresh_token: `${OAUTH_REFRESH_TOKEN}-rotated`,
          expires_in: 86_400,
        })
      }
      expect(['client-secret-fixture', 'desktop-secret-fixture']).toContain(
        new URLSearchParams(String(init.body)).get('client_secret'),
      )
      return jsonResponse({ access_token: OAUTH_TOKEN, refresh_token: OAUTH_REFRESH_TOKEN, expires_in: 86_400 })
    }
    if (url.pathname === '/api/v5/user') {
      return jsonResponse({
        id: 7,
        login: 'workbench-user',
        name: 'Workbench User',
        avatar_url: 'https://gitee.com/assets/avatar-fixture.png',
      })
    }
    if (url.pathname === '/api/v5/user/enterprises') {
      if (upstream.oauthStatus !== undefined) return jsonResponse({}, upstream.oauthStatus)
      if (url.searchParams.has('access_token')) return jsonResponse([{ id: 11, name: 'Example Enterprise' }])
      return jsonResponse({}, 401)
    }
    if (url.pathname.startsWith('/enterprises/') && upstream.mcpStatus !== undefined) {
      return jsonResponse({}, upstream.mcpStatus)
    }
    if (url.pathname === '/enterprises/11/programs') return jsonResponse([{ id: 22, name: 'Example Program' }])
    if (url.pathname === '/enterprises/11/programs/22') {
      const call = ++upstream.programCalls
      return upstream.programHandler?.(call) ?? jsonResponse({ id: 22, name: 'Example Program' })
    }
    if (url.pathname === '/enterprises/11/programs/22/projects') return jsonResponse([{ id: 33, path: 'frontend' }])
    if (url.pathname === '/enterprises/11/programs/22/overview') return jsonResponse({
      issues_count: 114,
      features_count: 1,
      tasks_count: 101,
      bugs_count: 12,
    })
    if (url.pathname === '/enterprises/11/issue_types/program_issue_types') {
      return jsonResponse({
        total_count: 5,
        data: [
          { id: 111, title: '需求', category: 'feature' },
          { id: 112, title: '任务', category: 'task' },
          { id: 113, title: 'BUG', category: 'task' },
          { id: 115, title: '优化', category: 'task' },
          { id: 114, title: '缺陷', category: 'bug' },
        ],
      })
    }
    if (url.pathname === '/enterprises/11/issue_types/enterprise_issue_types') {
      return jsonResponse({ total_count: 1, data: [{ id: 114, title: '缺陷', category: 'bug' }] })
    }
    if (url.pathname === '/enterprises/11/issue_types/114/issue_states') {
      return jsonResponse({ total_count: 1, data: [{ id: 900, title: '待处理' }] })
    }
    if (url.pathname === '/enterprises/11/issues' && url.searchParams.get('parent_id') === '44') {
      return jsonResponse({ total_count: 1, data: [{ id: 45, ident: 'TASK-45', parent_id: 44, title: 'Child issue' }] })
    }
    if (url.pathname === '/enterprises/11/issues') {
      return jsonResponse({ total_count: 1, data: [{ id: 44, issue_type: { id: 114, title: '缺陷' } }] })
    }
    if (url.pathname === '/enterprises/11/issues/44') {
      return jsonResponse({ id: 44, ident: 'BUG-44', title: 'Example issue detail', description: 'Detailed issue body' })
    }
    if (url.pathname === '/enterprises/11/issues/44/link_issues') return jsonResponse({ total_count: 1, data: [{ id: 46, ident: 'TASK-46', title: 'Related issue' }] })
    if (url.pathname === '/enterprises/11/issues/44/link_pull_request') return jsonResponse([{ id: 47, title: 'Fix issue #44', html_url: 'https://gitee.com/example/pulls/47' }])
    if (url.pathname === '/enterprises/11/issues/44/attach_files') return jsonResponse([{ id: 48, name: 'design.png', download_url: 'https://gitee.com/attach/design.png' }])
    if (url.pathname === '/enterprises/11/issues/44/notes') return jsonResponse({ total_count: 1, data: [{ id: 49, content: 'Comment' }] })
    if (url.pathname === '/enterprises/11/issues/44/operate_logs') return jsonResponse([{ id: 50, content: 'Updated status' }])
    if (url.pathname === '/enterprises/11/members') {
      return jsonResponse({ total_count: 1, data: [{ id: 7, username: 'workbench-user' }] })
    }
    if (url.pathname === '/enterprises/users') {
      return jsonResponse({ id: 7, username: 'workbench-user' })
    }
    if (url.pathname === '/enterprises/11/programs/22/issues') {
      const category = url.searchParams.get('issue_type_category')
      if (category !== null) {
        const counts: Record<string, number> = { requirement: 1, task: 101, bug: 12 }
        const totalCount = counts[category] ?? 0
        if (category === 'bug') {
          return jsonResponse({ total_count: totalCount, data: Array.from({ length: totalCount }, (_, index) => ({
            id: 1400 + index,
            ident: `BUG-${1400 + index}`,
            title: `Defect ${index + 1}`,
            issue_type: { category: 'bug', title: '缺陷' },
          })).slice((Number(url.searchParams.get('page') ?? '1') - 1) * Number(url.searchParams.get('per_page') ?? '20'), Number(url.searchParams.get('page') ?? '1') * Number(url.searchParams.get('per_page') ?? '20')) })
        }
        return jsonResponse({ total_count: totalCount, data: [] })
      }
      const issueTypeId = url.searchParams.get('issue_type_id')
      if (issueTypeId !== null) {
        const totalCounts: Record<string, number> = { '111': 1, '112': 58, '113': 28, '114': 12, '115': 15 }
        const totalCount = totalCounts[issueTypeId] ?? 0
        const page = Number(url.searchParams.get('page') ?? '1')
        const perPage = Number(url.searchParams.get('per_page') ?? '1')
        if (url.searchParams.has('search') && perPage === 1) return jsonResponse({ total_count: totalCount, data: [] })
        if (issueTypeId === '114') {
          const issues = Array.from({ length: totalCount }, (_, index) => ({
            id: 1400 + index,
            ident: `BUG-${1400 + index}`,
            title: `Defect ${index + 1}`,
            issue_type: { category: 'bug', title: '缺陷' },
          }))
          const offset = (page - 1) * perPage
          return jsonResponse({ total_count: totalCount, data: issues.slice(offset, offset + perPage) })
        }
        return jsonResponse({ total_count: totalCount, data: [] })
      }
      if (url.searchParams.get('per_page') === '20') {
        const call = ++upstream.issueCalls
        if (upstream.issueHandler !== undefined) return upstream.issueHandler(call)
      }
      return jsonResponse([{ id: 44, ident: 'REQ-44', title: 'Example requirement', issue_type: { category: 'requirement' } }])
    }
    throw new Error(`Unexpected Gitee URL: ${url}`)
  }))
  return { requests, upstream }
}
