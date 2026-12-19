/** Shared domain types for the Gitee Enterprise workbench browser plugin. */

export interface WorkbenchUser {
  readonly id: number | string
  readonly login: string
  readonly name: string | null
  readonly avatarUrl?: string | null | undefined
}

export interface WorkbenchStatus {
  readonly connected: boolean
  readonly user: WorkbenchUser | null
  readonly oauthExpiresAt: string | null
  readonly mcpTokenConfigured: boolean
  readonly oauthClientId?: string | null | undefined
  readonly oauthSecretConfigured?: boolean | undefined
  readonly desktop?: boolean | undefined
  readonly oauthRedirectUri?: string | undefined
  readonly oauthResult?: 'success' | 'failed' | null | undefined
}

export interface EnterpriseSummary {
  readonly id: number
  readonly name: string
  readonly path?: string | undefined
  readonly avatarUrl?: string | undefined
}

export interface ProgramSummary {
  readonly id: number
  readonly name: string
  readonly description?: string | undefined
  readonly status?: string | undefined
  readonly ident?: string | undefined
  readonly raw: Record<string, unknown>
}

export interface RepositorySummary {
  readonly id: number | string
  readonly name: string
  readonly path: string
  readonly fullName?: string | undefined
  readonly webUrl?: string | undefined
  readonly isPublic?: boolean | undefined
  readonly raw: Record<string, unknown>
}

export type WorkItemCategory = 'requirement' | 'task' | 'bug' | 'other'

export interface WorkItemSummary {
  readonly id: number | string
  readonly ident: string
  readonly title: string
  readonly description: string
  readonly category: WorkItemCategory
  readonly typeLabel: string
  readonly stateName: string
  readonly stateId?: number | string | undefined
  readonly priorityLabel?: string | undefined
  readonly labels: readonly string[]
  readonly createdAt?: string | undefined
  readonly planStartedAt?: string | undefined
  readonly deadline?: string | undefined
  readonly assigneeId?: number | string | undefined
  readonly assigneeName?: string | undefined
  readonly authorName?: string | undefined
  readonly updatedAt?: string | undefined
  readonly htmlUrl?: string | undefined
  readonly raw: Record<string, unknown>
}

/** Work-item fields retained on a session binding for immediate sidebar rendering. */
export type WorkItemSessionSummary = Pick<WorkItemSummary, 'ident' | 'title' | 'category' | 'typeLabel' | 'stateName' | 'assigneeName'>

export interface WorkItemFilterOption {
  readonly id: string
  readonly name: string
}

export interface WorkItemFilterData {
  readonly assignees: readonly WorkItemFilterOption[]
  readonly statesByCategory: Readonly<Record<'requirement' | 'task' | 'bug', readonly WorkItemFilterOption[]>>
}

export interface WorkItemDetailSnapshot {
  readonly workItemId: number | string
  readonly detail: Record<string, unknown>
  readonly children: unknown
  readonly childrenCount: number
  readonly relatedIssues: unknown
  readonly pullRequests: unknown
  readonly attachments: unknown
  readonly notes: unknown
  readonly operationLogs: unknown
  readonly loadedSections: readonly WorkItemDetailSection[]
  readonly loadingSections: readonly WorkItemDetailSection[]
  readonly sectionErrors: Readonly<Partial<Record<WorkItemDetailSection, WorkbenchFailure>>>
}

export type WorkItemDetailSection = 'related' | 'reviews' | 'attachments' | 'notes' | 'logs'

export interface ProjectDataSnapshot {
  readonly program: ProgramSummary
  readonly repositories: readonly RepositorySummary[]
  readonly overview?: ProjectOverviewSnapshot | undefined
  readonly loadedAt: string
  readonly cached: boolean
}

export interface ProjectOverviewSnapshot {
  readonly totalCount?: number | undefined
  readonly categoryCounts?: {
    readonly requirement?: number
    readonly task?: number
    readonly bug?: number
  } | undefined
  readonly raw: Record<string, unknown>
}

export interface IssuePageSnapshot {
  readonly issues: readonly WorkItemSummary[]
  readonly page: number
  readonly perPage: number
  readonly hasMore: boolean
  readonly totalCount?: number | undefined
  readonly loadedAt: string
  readonly cached: boolean
}

export interface IssuePageCacheEntry {
  readonly enterpriseId: number
  readonly programId: number
  readonly category: WorkItemCategory | 'all'
  readonly search: string
  readonly page: number
  readonly snapshot: IssuePageSnapshot
}

export interface RecentProjectRef {
  readonly enterpriseId: number
  readonly enterpriseName: string
  readonly programId: number
  readonly programName: string
}

export interface LocalProjectBinding {
  readonly enterpriseId: number
  readonly programId: number
  readonly localRootPath: string
  readonly workspaceId?: string | undefined
  readonly updatedAt: string
}

export type FailureKind =
  | 'unauthorized'
  | 'mcp-token-required'
  | 'forbidden'
  | 'not-found'
  | 'rate-limited'
  | 'network'
  | 'invalid-input'
  | 'unknown'

export interface WorkbenchFailure {
  readonly status: number
  readonly code: string
  readonly message: string
  readonly kind: FailureKind
}
