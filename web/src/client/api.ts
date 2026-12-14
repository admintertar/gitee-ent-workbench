/** Same-origin Host API client for `/gitee-ent-workbench/api/*`. */
import { normalizeEnterprises, normalizeIssuePage, normalizePrograms, normalizeProjectLoad } from './normalize.ts'
import type {
  EnterpriseSummary,
  FailureKind,
  IssuePageSnapshot,
  ProgramSummary,
  ProjectDataSnapshot,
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
    const code = typeof payload?.error?.code === 'string' ? payload.error.code : `http-${response.status}`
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
  startOAuth(input: { clientId: string; clientSecret: string }): Promise<{ authorizationUrl: string; redirectUri: string }>
  logout(): Promise<void>
  listEnterprises(page?: number, perPage?: number): Promise<EnterpriseSummary[]>
  saveMcpToken(token: string): Promise<{ configured: boolean }>
  deleteMcpToken(): Promise<{ configured: boolean }>
  listPrograms(enterpriseId: number, options?: { page?: number; perPage?: number; search?: string }): Promise<ProgramSummary[]>
  loadProject(enterpriseId: number, programId: number, options?: { refresh?: boolean }): Promise<ProjectDataSnapshot>
  listIssues(
    enterpriseId: number,
    programId: number,
    options?: { page?: number; perPage?: number; refresh?: boolean; search?: string },
  ): Promise<IssuePageSnapshot>
}

export function createWorkbenchApi(): WorkbenchApiClient {
  return {
    getStatus: () => requestJson<WorkbenchStatus>('/status'),
    startOAuth: input => requestJson<{ authorizationUrl: string; redirectUri: string }>('/oauth/start', {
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
    loadProject: async (enterpriseId, programId, options = {}) => {
      const suffix = options.refresh ? '?refresh=true' : ''
      const data = await requestJson<{ program: unknown; repositories: unknown; loadedAt: string; cached: boolean }>(
        `/enterprises/${enterpriseId}/programs/${programId}${suffix}`,
      )
      return normalizeProjectLoad(data, programId)
    },
    listIssues: async (enterpriseId, programId, options = {}) => {
      const query = new URLSearchParams({
        page: String(options.page ?? 1),
        per_page: String(options.perPage ?? 20),
      })
      if (options.refresh) query.set('refresh', 'true')
      const search = options.search?.trim()
      if (search) query.set('search', search)
      const data = await requestJson<{
        issues: unknown
        page: number
        perPage: number
        hasMore: boolean
        categoryCounts?: { requirement: number; task: number; bug: number }
        loadedAt: string
        cached: boolean
      }>(
        `/enterprises/${enterpriseId}/programs/${programId}/issues?${query}`,
      )
      return normalizeIssuePage(data)
    },
  }
}
