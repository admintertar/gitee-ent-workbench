/** Same-origin Host API client for `/gitee-ent-workbench/api/*`. */
import { normalizeEnterprises, normalizeIssuePage, normalizePrograms, normalizeProjectLoad, normalizeProjectOverview } from './normalize.ts'
import type {
  EnterpriseSummary,
  FailureKind,
  IssuePageSnapshot,
  ProgramSummary,
  ProjectDataSnapshot,
  ProjectOverviewSnapshot,
  WorkbenchFailure,
  WorkbenchStatus,
} from './types.ts'

const API_BASE = '/gitee-ent-workbench/api'
export const OAUTH_CALLBACK_PATH = '/gitee-ent-workbench/oauth/callback'

export class WorkbenchApiError extends Error implements WorkbenchFailure {
  readonly status: number
  readonly code: string
  readonly kind: FailureKind

  constructor(failure: WorkbenchFailure) {
    super(failure.message)
    this.name = 'WorkbenchApiError'
    this.status = failure.status
    this.code = failure.code
    this.kind = failure.kind
  }
}

export function classifyWorkbenchFailure(status: number, code: string): FailureKind {
  if (code === 'mcp-token-invalid' || code === 'mcp-token-required') return 'mcp-token-required'
  if (code === 'gitee-oauth-invalid' || code === 'gitee-unauthorized') return 'unauthorized'
  if (status === 409) return 'mcp-token-required'
  if (status === 401) return 'unauthorized'
  if (status === 403 || code === 'gitee-forbidden' || code === 'forbidden') return 'forbidden'
  if (status === 404 || code === 'gitee-not-found' || code === 'not-found') return 'not-found'
  if (status === 429 || code === 'gitee-rate-limited') return 'rate-limited'
  if (status === 400 || code.startsWith('invalid-')) return 'invalid-input'
  if (status === 0 || status >= 500) return 'network'
  return 'unknown'
}

export function toWorkbenchFailure(error: unknown): WorkbenchFailure {
  if (error instanceof WorkbenchApiError) {
    return { status: error.status, code: error.code, message: error.message, kind: error.kind }
  }
  const message = error instanceof Error ? error.message : '网络请求失败，请检查本机服务后重试。'
  return { status: 0, code: 'network-error', message, kind: 'network' }
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, {
      credentials: 'same-origin',
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    })
  } catch (error) {
    throw new WorkbenchApiError({
      status: 0,
      code: 'network-error',
      message: error instanceof Error && error.message ? `网络请求失败：${error.message}` : '无法连接本机工作台服务，请稍后重试。',
      kind: 'network',
    })
  }

  const payload = await response.json().catch(() => null) as
    | { error?: { code?: unknown; message?: unknown } }
    | null

  if (!response.ok) {
    const code = typeof payload?.error?.code === 'string'
      ? payload.error.code
      : `http-${response.status}`
    const message = typeof payload?.error?.message === 'string'
      ? payload.error.message
      : `工作台接口返回错误（HTTP ${response.status}）。`
    throw new WorkbenchApiError({
      status: response.status,
      code,
      message,
      kind: classifyWorkbenchFailure(response.status, code),
    })
  }

  return payload as T
}

export interface WorkbenchApiClient {
  getStatus(): Promise<WorkbenchStatus>
  getSshKey(): Promise<{ supported?: boolean; configured: boolean; publicKey: string | null }>
  generateSshKey(): Promise<{ configured: true; publicKey: string }>
  startOAuth(input: { clientId: string; clientSecret: string }): Promise<{ authorizationUrl: string; redirectUri: string; desktop?: boolean }>
  logout(): Promise<void>
  listEnterprises(page?: number, perPage?: number): Promise<EnterpriseSummary[]>
  saveMcpToken(token: string): Promise<{ configured: boolean }>
  deleteMcpToken(): Promise<{ configured: boolean }>
  listPrograms(enterpriseId: number, options?: { page?: number; perPage?: number; search?: string }): Promise<ProgramSummary[]>
  loadProject(enterpriseId: number, programId: number): Promise<ProjectDataSnapshot>
  loadProjectOverview(enterpriseId: number, programId: number): Promise<ProjectOverviewSnapshot>
  listIssues(
    enterpriseId: number,
    programId: number,
    options?: { page?: number; perPage?: number; search?: string; category?: 'requirement' | 'task' | 'bug' | 'other'; assigneeId?: string; stateIds?: string },
  ): Promise<IssuePageSnapshot>
  getWorkItemDetail(enterpriseId: number, workItemId: number | string): Promise<{
    detail: unknown
    children: unknown
    childrenCount: number
  }>
  getWorkItemDetailSection(enterpriseId: number, workItemId: number | string, section: 'related' | 'reviews' | 'attachments' | 'notes' | 'logs'): Promise<unknown>
  getOrCreateWorkItemSession(input: {
    enterpriseId: number
    programId: number
    workItemId: number | string
    sessionId: string
    workspaceId: string
    context: string
    summary?: import('./types.ts').WorkItemSessionSummary
    repositoryPaths?: readonly string[]
    activate?: boolean
    draftId?: string
  }): Promise<{ sessionId: string; existing: boolean }>
  discardWorkItemSessionDraft(input: {
    enterpriseId: number
    programId: number
    workItemId: number | string
    sessionId: string
    draftId: string
  }): Promise<{ ok: true }>
  listWorkItemSessions(enterpriseId: number, programId: number): Promise<{
    bindings: Array<{ workItemId: number | string; sessionId: string; summary?: import('./types.ts').WorkItemSessionSummary; repositoryPaths?: string[] }>
  }>
  listEnterpriseIssues(enterpriseId: number, options?: EnterpriseIssueQuery): Promise<{ issues: unknown; cached: boolean }>
  listIssueTypes(enterpriseId: number, options?: IssueTypeQuery): Promise<{ types: unknown; cached: boolean }>
  listIssueTypeStates(enterpriseId: number, issueTypeId: number, options?: PageQuery): Promise<{ states: unknown; cached: boolean }>
  getUserInfo(): Promise<{ user: unknown; cached: boolean }>
  listEnterpriseMembers(enterpriseId: number, options?: EnterpriseMemberQuery): Promise<{ members: unknown; cached: boolean }>
}

export type PageQuery = { page?: number; per_page?: number }

export type EnterpriseIssueQuery = PageQuery & Partial<{
  project_id: string
  program_id: string
  state: string
  only_related_me: '0' | '1'
  assignee_id: string
  author_id: string
  collaborator_ids: string
  created_at: string
  finished_at: string
  plan_started_at: string
  deadline: string
  search: string
  filter_child: '0' | '1'
  issue_state_ids: string
  issue_type_id: string
  label_ids: string
  priority: string
  scrum_sprint_ids: string
  scrum_version_ids: string
  kanban_ids: string
  kanban_column_ids: string
  sort: 'created_at' | 'updated_at' | 'deadline' | 'priority'
  direction: 'asc' | 'desc'
}>

export type IssueTypeQuery = PageQuery & Partial<{
  search: string
  sort: 'created_at' | 'updated_at' | 'serial'
  direction: 'asc' | 'desc'
  program_id: number
  scope: 'all' | 'customize'
  category: 'task' | 'bug' | 'requirement' | 'feature'
}>

export type EnterpriseMemberQuery = PageQuery & Partial<{
  ident: 'viewer' | 'member' | 'outsourced_member' | 'human_resources' | 'admin' | 'super_admin' | 'enterprise_owner'
  is_block: number
  group_id: number
  role_id: number
  search: string
  sort: 'created_at' | 'remark' | 'role' | 'occupation' | 'block_status'
  direction: 'asc' | 'desc'
  include_member_histories: boolean
}>

function queryString(options: object = {}): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined) query.set(key, String(value))
  }
  return query.toString()
}

export function createWorkbenchApi(): WorkbenchApiClient {
  return {
    getStatus: () => requestJson<WorkbenchStatus>('/status').catch(error => {
      if (error instanceof WorkbenchApiError && error.status === 404 && error.code === 'http-404') {
        throw new WorkbenchApiError({
          status: error.status,
          code: 'host-route-not-found',
          message: error.message,
          kind: error.kind,
        })
      }
      throw error
    }),
    getSshKey: () => requestJson('/ssh-key'),
    generateSshKey: () => requestJson('/ssh-key', { method: 'POST', body: JSON.stringify({}) }),
    startOAuth: input => requestJson<{ authorizationUrl: string; redirectUri: string; desktop?: boolean }>('/oauth/start', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
    logout: async () => {
      await requestJson<{ ok: boolean }>('/oauth/logout', { method: 'POST' })
    },
    listEnterprises: async (page = 1, perPage = 50) => {
      const data = await requestJson<{ enterprises: unknown }>(`/enterprises?page=${page}&per_page=${perPage}`)
      return normalizeEnterprises(data.enterprises)
    },
    saveMcpToken: token => requestJson<{ configured: boolean }>('/mcp-credential', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
    deleteMcpToken: () => requestJson<{ configured: boolean }>('/mcp-credential', {
      method: 'DELETE',
    }),
    listPrograms: async (enterpriseId, options = {}) => {
      const query = new URLSearchParams({
        page: String(options.page ?? 1),
        per_page: String(options.perPage ?? 50),
      })
      if (options.search && options.search.trim().length > 0) {
        query.set('search', options.search.trim())
      }
      const data = await requestJson<{ programs: unknown }>(`/enterprises/${enterpriseId}/programs?${query}`)
      return normalizePrograms(data.programs)
    },
    loadProject: async (enterpriseId, programId) => {
      const data = await requestJson<{ program: unknown; repositories: unknown; overview: unknown; loadedAt: string; cached: boolean }>(
        `/enterprises/${enterpriseId}/programs/${programId}`,
      )
      return normalizeProjectLoad(data, programId)
    },
    loadProjectOverview: async (enterpriseId, programId) => {
      const data = await requestJson<{ overview: unknown }>(`/enterprises/${enterpriseId}/programs/${programId}/overview`)
      return normalizeProjectOverview(data.overview)
    },
    listIssues: async (enterpriseId, programId, options = {}) => {
      const query = new URLSearchParams({
        page: String(options.page ?? 1),
        per_page: String(options.perPage ?? 20),
      })
      const search = options.search?.trim()
      if (search) query.set('search', search)
      if (options.category) query.set('category', options.category)
      if (options.assigneeId) query.set('assignee_id', options.assigneeId)
      if (options.stateIds) query.set('issue_state_ids', options.stateIds)
      const data = await requestJson<{
        issues: unknown
        page: number
        perPage: number
        hasMore: boolean
        loadedAt: string
        cached: boolean
      }>(
        `/enterprises/${enterpriseId}/programs/${programId}/issues?${query}`,
      )
      return normalizeIssuePage(data)
    },
    getWorkItemDetail: (enterpriseId, workItemId) => requestJson(
      `/enterprises/${enterpriseId}/issues/${encodeURIComponent(String(workItemId))}/detail`,
    ),
    getWorkItemDetailSection: async (enterpriseId, workItemId, section) => {
      const result = await requestJson<{ section: string; data: unknown }>(
        `/enterprises/${enterpriseId}/issues/${encodeURIComponent(String(workItemId))}/detail/${section}`,
      )
      return result.data
    },
    getOrCreateWorkItemSession: input => requestJson('/work-item-session', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
    discardWorkItemSessionDraft: input => requestJson('/work-item-session', {
      method: 'DELETE',
      body: JSON.stringify(input),
      keepalive: true,
    }),
    listWorkItemSessions: (enterpriseId, programId) => requestJson(
      `/enterprises/${enterpriseId}/work-item-sessions?${queryString({ program_id: programId })}`,
    ),
    listEnterpriseIssues: (enterpriseId, options = {}) => requestJson(
      `/enterprises/issues?${queryString({ enterprise_id: enterpriseId, ...options })}`,
    ),
    listIssueTypes: (enterpriseId, options = {}) => requestJson(
      `/issue-types?${queryString({ enterprise_id: enterpriseId, ...options })}`,
    ),
    listIssueTypeStates: (enterpriseId, issueTypeId, options = {}) => requestJson(
      `/enterprises/${enterpriseId}/issue-states?${queryString({ issue_type_id: issueTypeId, ...options })}`,
    ),
    getUserInfo: () => requestJson('/user'),
    listEnterpriseMembers: (enterpriseId, options = {}) => requestJson(
      `/enterprises/${enterpriseId}/members?${queryString(options)}`,
    ),
  }
}
