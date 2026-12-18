/** Public Gitee identity fields safe to expose to the workbench UI. */
export interface WorkbenchUser {
  readonly id: number | string
  readonly login: string
  readonly name: string | null
  readonly avatarUrl: string | null
}

export interface ResolvedMcpCredential {
  readonly value: string
}

/** Cached source payloads for one selected Gitee project. */
export interface ProjectData {
  readonly program: unknown
  readonly repositories: unknown
  readonly overview: unknown
  readonly loadedAt: string
}

/** One paginated work-item response stored for project navigation. */
export interface IssuePageData {
  readonly issues: unknown
  readonly page: number
  readonly perPage: number
  readonly hasMore: boolean
  readonly loadedAt: string
}
