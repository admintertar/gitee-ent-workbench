/** Handle MCP credentials and enterprise project, issue, and detail routes. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import { MCP_CREDENTIAL } from '../config.ts'
import type { ProjectData, IssuePageData } from '../gitee/types.ts'
import { mcpEnterpriseRead } from '../gitee/api.ts'
import { readJson, sendJson, sendError } from '../http/responses.ts'
import { parseIdentifier, parsePage, copyAllowedQuery, listLength, listRecords, listTotalCount } from '../http/parsing.ts'
import type { ApiRuntime } from './runtime.ts'

/** 每个已匹配的分支都返回 true，包括会话或凭据校验已响应的情况。 */
export async function handleEnterpriseRoute(
  runtime: ApiRuntime,
  request: IncomingMessage,
  response: ServerResponse,
  peer: PeerScope | undefined,
  segments: readonly string[],
  requestUrl: URL,
): Promise<boolean> {
  const { ctx, requireSession, requireMcpToken } = runtime
  if ((request.method === 'POST' || request.method === 'DELETE')
    && segments.length === 1 && segments[0] === 'mcp-credential') {
    if (await requireSession(request, response, peer) === undefined) return true
    if (request.method === 'DELETE') {
      await ctx.credentials.unset(MCP_CREDENTIAL)
    } else {
      const body = await readJson(request)
      const token = typeof body?.token === 'string' ? body.token.trim() : ''
      if (!token || token.length > 4096) {
        sendError(response, 400, 'invalid-mcp-token', '请填写有效的 Gitee 企业 MCP 令牌。')
        return true
      }
      await ctx.credentials.set(MCP_CREDENTIAL, token)
    }
    sendJson(response, 200, { configured: (await ctx.credentials.describe(MCP_CREDENTIAL)).configured })
    return true
  }

  if (request.method === 'GET' && segments.length === 3 && segments[0] === 'enterprises' && segments[2] === 'programs') {
    if (await requireSession(request, response, peer) === undefined) return true
    const enterpriseId = parseIdentifier(segments[1] ?? '')
    if (enterpriseId === undefined) {
      sendError(response, 400, 'invalid-enterprise-id', 'enterpriseId 必须是正整数。')
      return true
    }
    const credential = await requireMcpToken(response)
    if (credential === undefined) return true
    const page = parsePage(requestUrl.searchParams.get('page'), 1, Number.MAX_SAFE_INTEGER)
    const perPage = parsePage(requestUrl.searchParams.get('per_page'), 50, 100)
    const search = requestUrl.searchParams.get('search')
    const query = new URLSearchParams({ page: String(page), per_page: String(perPage) })
    if (search !== null && search.length > 0 && search.length <= 100) query.set('search', search)
    const programs = await mcpEnterpriseRead(`/${enterpriseId}/programs?${query}`, credential.value)
    sendJson(response, 200, { programs })
    return true
  }

  if (request.method === 'GET' && segments.length === 2 && segments[0] === 'enterprises' && segments[1] === 'issues') {
    if (await requireSession(request, response, peer) === undefined) return true
    const enterpriseId = parseIdentifier(requestUrl.searchParams.get('enterprise_id') ?? '')
    if (enterpriseId === undefined) {
      sendError(response, 400, 'invalid-enterprise-id', 'enterprise_id 必须是正整数。')
      return true
    }
    const credential = await requireMcpToken(response)
    if (credential === undefined) return true
    const query = copyAllowedQuery(requestUrl.searchParams, [
      'project_id', 'program_id', 'state', 'only_related_me', 'assignee_id', 'author_id',
      'collaborator_ids', 'created_at', 'finished_at', 'plan_started_at', 'deadline', 'search',
      'filter_child', 'issue_state_ids', 'issue_type_id', 'label_ids', 'priority',
      'scrum_sprint_ids', 'scrum_version_ids', 'kanban_ids', 'kanban_column_ids', 'sort',
      'direction', 'page', 'per_page',
    ])
    query.set('show_scrum_sprints', 'true')
    const issues = await mcpEnterpriseRead(`/${enterpriseId}/issues?${query}`, credential.value)
    sendJson(response, 200, { issues, cached: false })
    return true
  }

  if (request.method === 'GET' && segments.length === 1 && segments[0] === 'issue-types') {
    if (await requireSession(request, response, peer) === undefined) return true
    const enterpriseId = parseIdentifier(requestUrl.searchParams.get('enterprise_id') ?? '')
    if (enterpriseId === undefined) {
      sendError(response, 400, 'invalid-enterprise-id', 'enterprise_id 必须是正整数。')
      return true
    }
    const credential = await requireMcpToken(response)
    if (credential === undefined) return true
    const query = copyAllowedQuery(requestUrl.searchParams, [
      'search', 'sort', 'direction', 'program_id', 'scope', 'category', 'page', 'per_page',
    ])
    const types = await mcpEnterpriseRead(`/${enterpriseId}/issue_types/enterprise_issue_types?${query}`, credential.value)
    sendJson(response, 200, { types, cached: false })
    return true
  }

  if (request.method === 'GET' && segments.length === 3 && segments[0] === 'enterprises'
    && segments[2] === 'issue-states') {
    if (await requireSession(request, response, peer) === undefined) return true
    const enterpriseId = parseIdentifier(segments[1] ?? '')
    const issueTypeId = parseIdentifier(requestUrl.searchParams.get('issue_type_id') ?? '')
    if (enterpriseId === undefined || issueTypeId === undefined) {
      sendError(response, 400, 'invalid-issue-state-query', '企业 ID 和 issue_type_id 必须是正整数。')
      return true
    }
    const credential = await requireMcpToken(response)
    if (credential === undefined) return true
    const query = copyAllowedQuery(requestUrl.searchParams, ['sort', 'direction', 'page', 'per_page'])
    const states = await mcpEnterpriseRead(`/${enterpriseId}/issue_types/${issueTypeId}/issue_states?${query}`, credential.value)
    sendJson(response, 200, { states, cached: false })
    return true
  }

  if (request.method === 'GET' && segments.length === 1 && segments[0] === 'user') {
    if (await requireSession(request, response, peer) === undefined) return true
    const credential = await requireMcpToken(response)
    if (credential === undefined) return true
    const user = await mcpEnterpriseRead('/users', credential.value)
    sendJson(response, 200, { user, cached: false })
    return true
  }

  if (request.method === 'GET' && segments.length === 3 && segments[0] === 'enterprises'
    && segments[2] === 'members') {
    if (await requireSession(request, response, peer) === undefined) return true
    const enterpriseId = parseIdentifier(segments[1] ?? '')
    if (enterpriseId === undefined) {
      sendError(response, 400, 'invalid-enterprise-id', 'enterpriseId 必须是正整数。')
      return true
    }
    const credential = await requireMcpToken(response)
    if (credential === undefined) return true
    const query = copyAllowedQuery(requestUrl.searchParams, [
      'ident', 'is_block', 'group_id', 'role_id', 'search', 'sort', 'direction',
      'include_member_histories', 'page', 'per_page',
    ])
    const members = await mcpEnterpriseRead(`/${enterpriseId}/members?${query}`, credential.value)
    sendJson(response, 200, { members, cached: false })
    return true
  }

  if (request.method === 'GET' && segments.length === 4 && segments[0] === 'enterprises' && segments[2] === 'programs') {
    const session = await requireSession(request, response, peer)
    if (session === undefined) return true
    const enterpriseId = parseIdentifier(segments[1] ?? '')
    const programId = parseIdentifier(segments[3] ?? '')
    if (enterpriseId === undefined || programId === undefined) {
      sendError(response, 400, 'invalid-project-id', 'enterpriseId 和 programId 必须是正整数。')
      return true
    }
    const credential = await requireMcpToken(response)
    if (credential === undefined) return true
    const repositoriesPath = `/${enterpriseId}/programs/${programId}/projects?page=1&per_page=100`
    const programPath = `/${enterpriseId}/programs/${programId}`
    const overviewPath = `/${enterpriseId}/programs/${programId}/overview`
    // 项目切换需要项目、仓库和概况全部就绪，再返回同一次加载的结果。
    const [program, repositories, overview] = await Promise.all([
      mcpEnterpriseRead(programPath, credential.value),
      mcpEnterpriseRead(repositoriesPath, credential.value),
      mcpEnterpriseRead(overviewPath, credential.value),
    ])
    const value: ProjectData = { program, repositories, overview, loadedAt: new Date().toISOString() }
    sendJson(response, 200, { ...value, cached: false })
    return true
  }

  if (request.method === 'GET' && segments.length === 5 && segments[0] === 'enterprises'
    && segments[2] === 'programs' && segments[4] === 'overview') {
    if (await requireSession(request, response, peer) === undefined) return true
    const enterpriseId = parseIdentifier(segments[1] ?? '')
    const programId = parseIdentifier(segments[3] ?? '')
    if (enterpriseId === undefined || programId === undefined) {
      sendError(response, 400, 'invalid-project-id', 'enterpriseId 和 programId 必须是正整数。')
      return true
    }
    const credential = await requireMcpToken(response)
    if (credential === undefined) return true
    const overview = await mcpEnterpriseRead(`/${enterpriseId}/programs/${programId}/overview`, credential.value)
    sendJson(response, 200, { overview, loadedAt: new Date().toISOString(), cached: false })
    return true
  }

  if (request.method === 'GET' && segments.length === 5 && segments[0] === 'enterprises'
    && segments[2] === 'programs' && segments[4] === 'issues') {
    if (await requireSession(request, response, peer) === undefined) return true
    const enterpriseId = parseIdentifier(segments[1] ?? '')
    const programId = parseIdentifier(segments[3] ?? '')
    if (enterpriseId === undefined || programId === undefined) {
      sendError(response, 400, 'invalid-project-id', 'enterpriseId 和 programId 必须是正整数。')
      return true
    }
    const credential = await requireMcpToken(response)
    if (credential === undefined) return true
    const page = parsePage(requestUrl.searchParams.get('page'), 1, Number.MAX_SAFE_INTEGER)
    const perPage = parsePage(requestUrl.searchParams.get('per_page'), 20, 100)
    const search = requestUrl.searchParams.get('search')?.trim() ?? ''
    const category = requestUrl.searchParams.get('category')
    const assigneeId = requestUrl.searchParams.get('assignee_id')
    const stateIds = requestUrl.searchParams.get('issue_state_ids')
    if (search.length > 100) {
      sendError(response, 400, 'invalid-search', '工作项搜索词不能超过 100 个字符。')
      return true
    }
    if (category !== null && category !== 'requirement' && category !== 'task' && category !== 'bug') {
      sendError(response, 400, 'invalid-category', '工作项分类无效。')
      return true
    }
    const issueQuery = new URLSearchParams({ page: String(page), per_page: String(perPage) })
    if (search) issueQuery.set('search', search)
    if (assigneeId !== null && /^\d+$/.test(assigneeId)) issueQuery.set('assignee_id', assigneeId)
    if (stateIds !== null && /^[\d,]+$/.test(stateIds)) issueQuery.set('issue_state_ids', stateIds)
    if (category !== null) {
      issueQuery.set('issue_type_category', category)
    }
    const issues = await mcpEnterpriseRead(
      `/${enterpriseId}/programs/${programId}/issues?${issueQuery}`,
      credential.value,
    )
    const totalCount = listTotalCount(issues)
    const value: IssuePageData = {
      issues,
      page,
      perPage,
      hasMore: totalCount !== undefined
        ? page * perPage < totalCount
        : listLength(issues) >= perPage,
      loadedAt: new Date().toISOString(),
    }
    sendJson(response, 200, { ...value, cached: false })
    return true
  }

  if (request.method === 'GET' && segments.length === 6 && segments[0] === 'enterprises'
    && segments[2] === 'issues' && segments[4] === 'detail') {
    if (await requireSession(request, response, peer) === undefined) return true
    const enterpriseId = parseIdentifier(segments[1] ?? '')
    const issueId = segments[3] ?? ''
    const section = segments[5]
    if (enterpriseId === undefined || !/^[A-Za-z0-9_-]{1,100}$/.test(issueId)) {
      sendError(response, 400, 'invalid-work-item-id', '企业 ID 或工作项 ID 无效。')
      return true
    }
    if (section !== 'related' && section !== 'reviews' && section !== 'attachments'
      && section !== 'notes' && section !== 'logs') {
      sendError(response, 404, 'not-found', '未找到工作项详情区块。')
      return true
    }
    const credential = await requireMcpToken(response)
    if (credential === undefined) return true
    const basePath = `/${enterpriseId}/issues/${encodeURIComponent(issueId)}`
    const sectionPaths = {
      related: `${basePath}/link_issues?page=1&per_page=100`,
      reviews: `${basePath}/link_pull_request?page=1&per_page=100`,
      attachments: `${basePath}/attach_files`,
      notes: `${basePath}/notes?page=1&per_page=100&direction=desc`,
      logs: `${basePath}/operate_logs?limit=100`,
    } as const
    const data = await mcpEnterpriseRead(sectionPaths[section], credential.value)
    sendJson(response, 200, { section, data, cached: false })
    return true
  }

  if (request.method === 'GET' && segments.length === 5 && segments[0] === 'enterprises'
    && segments[2] === 'issues' && segments[4] === 'detail') {
    if (await requireSession(request, response, peer) === undefined) return true
    const enterpriseId = parseIdentifier(segments[1] ?? '')
    const issueId = segments[3] ?? ''
    if (enterpriseId === undefined || !/^[A-Za-z0-9_-]{1,100}$/.test(issueId)) {
      sendError(response, 400, 'invalid-work-item-id', '企业 ID 或工作项 ID 无效。')
      return true
    }
    const credential = await requireMcpToken(response)
    if (credential === undefined) return true
    const basePath = `/${enterpriseId}/issues/${encodeURIComponent(issueId)}`
    // 等待两项读取结束后统一处理错误，保留详情与子项响应的原有约定。
    const [detail, children] = await Promise.allSettled([
      mcpEnterpriseRead(`${basePath}?qt=id`, credential.value),
      mcpEnterpriseRead(`/${enterpriseId}/issues?parent_id=${encodeURIComponent(issueId)}&page=1&per_page=100`, credential.value),
    ])
    if (detail.status === 'rejected') throw detail.reason
    if (children.status === 'rejected') throw children.reason
    const childPayload = children.value
    const childRecords = listRecords(childPayload)
    const childTotalCount = typeof childPayload === 'object' && childPayload !== null && !Array.isArray(childPayload)
      ? listTotalCount(childPayload) ?? childRecords.length
      : childRecords.length
    sendJson(response, 200, {
      detail: detail.value,
      children: childRecords,
      childrenCount: childTotalCount,
      loadedAt: new Date().toISOString(),
      cached: false,
    })
    return true
  }
  return false
}
