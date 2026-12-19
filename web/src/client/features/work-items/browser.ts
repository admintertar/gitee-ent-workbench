/** Work-item lists, filters, and lazy detail request state. */
import { normalizeWorkItemFilterData, unwrapList } from '../../normalize.ts'
import { toWorkbenchFailure } from '../../api.ts'
import { DEFAULT_ISSUES_PER_PAGE } from './constants.ts'
import type {
  IssuePageSnapshot,
  WorkbenchFailure,
  WorkItemDetailSection,
  WorkItemDetailSnapshot,
  WorkItemFilterData,
} from '../../types.ts'
import type { WorkbenchBridge, WorkItemFilter, WorkbenchSnapshot } from '../../workbenchStore.ts'

/** Cache work-item filters and detail requests while discarding stale project responses. */
type SnapshotPatch = Partial<WorkbenchSnapshot> | ((previous: WorkbenchSnapshot) => WorkbenchSnapshot)

interface WorkItemBrowserDependencies {
  readonly bridge: WorkbenchBridge
  readonly getSnapshot: () => WorkbenchSnapshot
  readonly patchState: (patch: SnapshotPatch) => void
  readonly isDisposed: () => boolean
}

function detailSectionValue(section: WorkItemDetailSection, value: unknown): Partial<WorkItemDetailSnapshot> {
  if (section === 'related') return { relatedIssues: value }
  if (section === 'reviews') return { pullRequests: value }
  if (section === 'attachments') return { attachments: value }
  if (section === 'notes') return { notes: value }
  return { operationLogs: value }
}

/** 侧栏只复用未筛选的分页，缓存键和列表查询使用同一套编码。 */
export function issueCacheKey(search = '', assignee = '', state = ''): string {
  return [search, assignee, state].join('\u0000')
}

/** Own issue queries, filter metadata, and lazy detail requests for one mounted workbench. */
export function createWorkItemBrowserStore({ bridge, getSnapshot, patchState, isDisposed }: WorkItemBrowserDependencies) {
  let issueQueryRevision = 0
  const filterDataByProjectKey = new Map<string, WorkItemFilterData>()
  const filterDataFailureByProjectKey = new Map<string, WorkbenchFailure>()
  const filterDataLoads = new Map<string, Promise<void>>()
  let displayedFilterProjectKey: string | undefined
  const workItemDetailCache = new Map<string, WorkItemDetailSnapshot>()
  const workItemDetailLoads = new Map<string, Promise<WorkItemDetailSnapshot>>()
  const workItemDetailSectionLoads = new Map<string, Promise<{ readonly data: unknown; readonly version: number }>>()
  const workItemDetailSectionVersions = new Map<string, number>()
  let detailRequestRevision = 0

  const cachedIssuePage = (category: WorkItemFilter, search: string, page: number): IssuePageSnapshot | undefined => {
    const enterpriseId = getSnapshot().activeProject?.enterprise.id
    const programId = getSnapshot().activeProject?.program.id
    const entry = getSnapshot().issuePageCache.find(candidate => candidate.category === category
      && candidate.enterpriseId === enterpriseId && candidate.programId === programId
      && candidate.search === search && candidate.page === page)
    return entry?.snapshot
  }

  const cacheIssuePage = (category: WorkItemFilter, search: string, page: number, snapshot: IssuePageSnapshot): void => {
    const active = getSnapshot().activeProject
    if (active === undefined) return
    const next = getSnapshot().issuePageCache.filter(entry => !(entry.enterpriseId === active.enterprise.id
      && entry.programId === active.program.id && entry.category === category
      && entry.search === search && entry.page === page))
    patchState({ issuePageCache: [...next, {
      enterpriseId: active.enterprise.id,
      programId: active.program.id,
      category,
      search,
      page,
      snapshot,
    }] })
  }

  const currentIssueCacheKey = (search: string): string =>
    issueCacheKey(search, getSnapshot().assigneeFilter, getSnapshot().stateFilter)

  /** Load filter metadata once per project, keeping it separate from list errors. */
  const loadWorkItemFilterDataForProject = async (force: boolean): Promise<void> => {
    const active = getSnapshot().activeProject
    if (active === undefined) return
    const projectKey = String(active.enterprise.id) + ':' + active.program.id
    const cachedFilters = filterDataByProjectKey.get(projectKey)
    const cachedError = filterDataFailureByProjectKey.get(projectKey)
    const projectChanged = displayedFilterProjectKey !== projectKey
    displayedFilterProjectKey = projectKey
    const existingLoad = filterDataLoads.get(projectKey)
    if (existingLoad !== undefined) {
      if (projectChanged || !getSnapshot().workItemFilterLoading || getSnapshot().workItemFilterError !== undefined) {
        patchState({
          workItemFilters: cachedFilters ?? { assignees: [], statesByCategory: { requirement: [], task: [], bug: [] } },
          workItemFilterLoading: true,
          workItemFilterError: undefined,
        })
      }
      return existingLoad
    }
    if (!force && (cachedFilters !== undefined || cachedError !== undefined)) {
      if (projectChanged || (cachedFilters !== undefined && getSnapshot().workItemFilters !== cachedFilters)
        || getSnapshot().workItemFilterError !== cachedError || getSnapshot().workItemFilterLoading) {
        patchState({
          workItemFilters: cachedFilters ?? { assignees: [], statesByCategory: { requirement: [], task: [], bug: [] } },
          workItemFilterLoading: false,
          workItemFilterError: cachedError,
        })
      }
      return
    }

    const isCurrentProject = () => {
      const current = getSnapshot().activeProject
      return current !== undefined && String(current.enterprise.id) + ':' + current.program.id === projectKey
    }
    const loadMembers = async (): Promise<unknown[]> => {
      const members: unknown[] = []
      const perPage = 100
      let page = 1
      let totalCount: number | undefined
      while (true) {
        const result = await bridge.api.listEnterpriseMembers(active.enterprise.id, { page, per_page: perPage })
        const batch = unwrapList(result.members)
        members.push(...batch.items)
        totalCount = batch.totalCount ?? totalCount
        if (batch.items.length === 0 || (totalCount !== undefined
          ? members.length >= totalCount
          : batch.items.length < perPage)) break
        page += 1
      }
      return members
    }

    patchState({
      workItemFilters: cachedFilters ?? { assignees: [], statesByCategory: { requirement: [], task: [], bug: [] } },
      workItemFilterLoading: true,
      workItemFilterError: undefined,
    })

    const load = (async () => {
      const [membersResult, typesResult] = await Promise.allSettled([
        loadMembers(),
        bridge.api.listIssueTypes(active.enterprise.id, { program_id: active.program.id, page: 1, per_page: 100 }),
      ])
      const failures: unknown[] = []
      const members = membersResult.status === 'fulfilled' ? membersResult.value : []
      if (membersResult.status === 'rejected') failures.push(membersResult.reason)

      const typeItems = typesResult.status === 'fulfilled' ? unwrapList(typesResult.value.types).items : []
      if (typesResult.status === 'rejected') failures.push(typesResult.reason)
      const categoryTypeIds = new Map<'requirement' | 'task' | 'bug', number[]>()
      for (const value of typeItems) {
        if (typeof value !== 'object' || value === null) continue
        const type = value as Record<string, unknown>
        const category = type.category
        const id = typeof type.id === 'number' ? type.id : typeof type.id === 'string' ? Number(type.id) : undefined
        if ((category === 'requirement' || category === 'task' || category === 'bug') && id !== undefined && Number.isSafeInteger(id)) {
          categoryTypeIds.set(category, [...(categoryTypeIds.get(category) ?? []), id])
        }
      }
      const stateEntries = await Promise.all((['requirement', 'task', 'bug'] as const).map(async category => {
        const typeIds = categoryTypeIds.get(category) ?? []
        const results = await Promise.allSettled(typeIds.map(typeId =>
          bridge.api.listIssueTypeStates(active.enterprise.id, typeId, { page: 1, per_page: 100 })))
        const categoryStates = results.flatMap(result => {
          if (result.status === 'rejected') {
            failures.push(result.reason)
            return []
          }
          return unwrapList(result.value.states).items
        })
        return [category, categoryStates] as const
      }))

      if (isDisposed()) return
      const filters = normalizeWorkItemFilterData(members, Object.fromEntries(stateEntries) as Record<'requirement' | 'task' | 'bug', unknown>)
      filterDataByProjectKey.set(projectKey, filters)
      const failure = failures.length > 0 ? toWorkbenchFailure(failures[0]) : undefined
      if (failure === undefined) filterDataFailureByProjectKey.delete(projectKey)
      else filterDataFailureByProjectKey.set(projectKey, failure)
      if (!isCurrentProject()) return
      patchState({
        workItemFilters: filters,
        workItemFilterLoading: false,
        workItemFilterError: failure,
      })
    })().catch(error => {
      if (isDisposed()) return
      const failure = toWorkbenchFailure(error)
      filterDataFailureByProjectKey.set(projectKey, failure)
      if (!isCurrentProject()) return
      patchState({ workItemFilterLoading: false, workItemFilterError: failure })
    }).finally(() => {
      filterDataLoads.delete(projectKey)
    })
    filterDataLoads.set(projectKey, load)
    return load
  }

  const loadWorkItemFilterData = (): Promise<void> => loadWorkItemFilterDataForProject(false)
  const retryWorkItemFilterData = (): Promise<void> => loadWorkItemFilterDataForProject(true)

  const refreshOverviewIfCountsDrift = async (
    snapshot: IssuePageSnapshot,
    search: string,
    category: WorkItemFilter,
  ): Promise<IssuePageSnapshot> => {
    const currentProjectData = getSnapshot().projectData
    const overview = currentProjectData?.overview
    if (search || getSnapshot().assigneeFilter || getSnapshot().stateFilter || overview === undefined) return snapshot
    if (category === 'other' || snapshot.totalCount === undefined) return snapshot
    const expectedCount = category === 'all' ? overview.totalCount : overview.categoryCounts?.[category]
    if (expectedCount === undefined || snapshot.totalCount === expectedCount) return snapshot

    const active = getSnapshot().activeProject
    if (active === undefined) return snapshot
    const revision = issueQueryRevision
    const refreshedOverview = await bridge.api.loadProjectOverview(active.enterprise.id, active.program.id)
    const refreshedPage = await bridge.api.listIssues(active.enterprise.id, active.program.id, {
      page: snapshot.page,
      perPage: snapshot.perPage,
      ...(category === 'all' ? {} : { category }),
    })
    const projectData = getSnapshot().projectData
    if (isDisposed() || revision !== issueQueryRevision || !projectData || projectData !== currentProjectData) return snapshot
    // 概览可能只刷新部分分类。当前分类优先用新概览，缺项时采用本次无筛选列表的总数。
    const listCount = refreshedPage.totalCount ?? snapshot.totalCount
    const categoryCounts = { ...projectData.overview?.categoryCounts, ...refreshedOverview.categoryCounts }
    if (category !== 'all' && refreshedOverview.categoryCounts?.[category] === undefined) {
      categoryCounts[category] = listCount
    }
    const mergedOverview = {
      totalCount: refreshedOverview.totalCount ?? (category === 'all' ? listCount : overview.totalCount),
      categoryCounts,
      raw: refreshedOverview.raw,
    }
    // 调用方会把新页面写入缓存，避免在切换筛选条件后重复写入。
    patchState({ projectData: { ...projectData, overview: mergedOverview }, issuePageCache: [] })
    return refreshedPage
  }
  const searchIssues = async (search: string): Promise<void> => {
    const active = getSnapshot().activeProject
    const revision = issueQueryRevision
    if (active === undefined) return
    const normalizedSearch = search.trim()
    const cacheKey = currentIssueCacheKey(normalizedSearch)
    const cached = cachedIssuePage(getSnapshot().categoryFilter, cacheKey, 1)
    if (cached !== undefined) {
      patchState({
        issuePage: cached,
        issuesPageNumber: 1,
        selectedWorkItemId: undefined,
        busyAction: null,
        error: undefined,
      })
      return
    }
    patchState({ busyAction: 'issues-search', error: undefined })
    try {
      let pageData = await bridge.api.listIssues(
        active.enterprise.id,
        active.program.id,
        {
          page: 1,
          perPage: DEFAULT_ISSUES_PER_PAGE,
          search: normalizedSearch,
          ...(getSnapshot().categoryFilter === 'all' ? {} : { category: getSnapshot().categoryFilter as 'requirement' | 'task' | 'bug' | 'other' }),
          ...(getSnapshot().assigneeFilter ? { assigneeId: getSnapshot().assigneeFilter } : {}),
          ...(getSnapshot().stateFilter ? { stateIds: getSnapshot().stateFilter } : {}),
        },
      )
      if (isDisposed() || revision !== issueQueryRevision || getSnapshot().activeProject?.program.id !== active.program.id) return
      pageData = await refreshOverviewIfCountsDrift(pageData, normalizedSearch, getSnapshot().categoryFilter)
      if (isDisposed() || revision !== issueQueryRevision || getSnapshot().activeProject?.program.id !== active.program.id) return
      cacheIssuePage(getSnapshot().categoryFilter, cacheKey, 1, pageData)
      patchState({
        issuePage: pageData,
        issuesPageNumber: 1,
        selectedWorkItemId: undefined,
        busyAction: null,
      })
    } catch (err) {
      if (isDisposed() || revision !== issueQueryRevision) return
      patchState({ error: toWorkbenchFailure(err), busyAction: null })
    }
  }

  const loadMoreIssues = async (): Promise<void> => {
    const active = getSnapshot().activeProject
    const currentPage = getSnapshot().issuePage
    if (active === undefined || currentPage === undefined || !currentPage.hasMore
      || getSnapshot().busyAction === 'issues-page' || getSnapshot().busyAction === 'issues-search') return
    const revision = issueQueryRevision
    const nextPage = getSnapshot().issuesPageNumber + 1
    const search = getSnapshot().issueQuery.trim()
    const cacheKey = currentIssueCacheKey(search)
    const cached = cachedIssuePage(getSnapshot().categoryFilter, cacheKey, nextPage)
    if (cached !== undefined) {
      const existing = getSnapshot().issuePage?.issues ?? []
      const knownIds = new Set(existing.map(issue => issue.id))
      patchState({
        issuePage: { ...cached, issues: [...existing, ...cached.issues.filter(issue => !knownIds.has(issue.id))] },
        issuesPageNumber: nextPage,
      })
      return
    }
    patchState({ busyAction: 'issues-page', error: undefined })
    try {
      let pageData = await bridge.api.listIssues(
        active.enterprise.id,
        active.program.id,
        {
          page: nextPage,
          perPage: DEFAULT_ISSUES_PER_PAGE,
          search,
          ...(getSnapshot().categoryFilter === 'all' ? {} : { category: getSnapshot().categoryFilter as 'requirement' | 'task' | 'bug' | 'other' }),
          ...(getSnapshot().assigneeFilter ? { assigneeId: getSnapshot().assigneeFilter } : {}),
          ...(getSnapshot().stateFilter ? { stateIds: getSnapshot().stateFilter } : {}),
        },
      )
      if (isDisposed() || revision !== issueQueryRevision || getSnapshot().activeProject?.program.id !== active.program.id) return
      pageData = await refreshOverviewIfCountsDrift(pageData, search, getSnapshot().categoryFilter)
      if (isDisposed() || revision !== issueQueryRevision || getSnapshot().activeProject?.program.id !== active.program.id) return
      cacheIssuePage(getSnapshot().categoryFilter, cacheKey, nextPage, pageData)
      const existing = getSnapshot().issuePage?.issues ?? []
      const knownIds = new Set(existing.map(issue => issue.id))
      patchState({
        issuePage: {
          ...pageData,
          issues: [...existing, ...pageData.issues.filter(issue => !knownIds.has(issue.id))],
        },
        issuesPageNumber: nextPage,
        busyAction: null,
      })
    } catch (err) {
      if (isDisposed() || revision !== issueQueryRevision) return
      patchState({ error: toWorkbenchFailure(err), busyAction: null })
    }
  }
  const loadWorkItemDetail = async (workItemId: number | string | undefined): Promise<void> => {
    const revision = ++detailRequestRevision
    const active = getSnapshot().activeProject
    if (workItemId === undefined || active === undefined) {
      patchState({ workItemDetail: undefined, workItemDetailLoading: false, workItemDetailError: undefined })
      return
    }
    const key = `${active.enterprise.id}:${active.program.id}:${String(workItemId)}`
    const cached = workItemDetailCache.get(key)
    if (cached !== undefined) {
      patchState({ workItemDetail: cached, workItemDetailLoading: false, workItemDetailError: undefined })
      return
    }
    patchState({ workItemDetailLoading: true, workItemDetailError: undefined })
    try {
      let loading = workItemDetailLoads.get(key)
      if (loading === undefined) {
        loading = bridge.api.getWorkItemDetail(active.enterprise.id, workItemId).then(result => {
          const snapshot: WorkItemDetailSnapshot = {
            workItemId,
            detail: {
              ...(typeof result.detail === 'object' && result.detail !== null ? result.detail as Record<string, unknown> : {}),
              children: result.children,
              children_count: result.childrenCount,
            },
            children: result.children,
            childrenCount: result.childrenCount,
            relatedIssues: undefined,
            pullRequests: undefined,
            attachments: undefined,
            notes: undefined,
            operationLogs: undefined,
            loadedSections: [],
            loadingSections: [],
            sectionErrors: {},
          }
          workItemDetailCache.set(key, snapshot)
          return snapshot
        }).finally(() => {
          workItemDetailLoads.delete(key)
        })
        workItemDetailLoads.set(key, loading)
      }
      const snapshot = await loading
      if (isDisposed() || revision !== detailRequestRevision || String(getSnapshot().selectedWorkItemId) !== String(workItemId)) return
      patchState({
        workItemDetail: snapshot,
        workItemDetailLoading: false,
      })
    } catch (error) {
      if (isDisposed() || revision !== detailRequestRevision) return
      patchState({ workItemDetailLoading: false, workItemDetailError: toWorkbenchFailure(error) })
    }
  }

  /** Read one detail section lazily and reuse its result across tab switches. */
  const loadWorkItemDetailSection = async (section: WorkItemDetailSection, force = false): Promise<void> => {
    const workItemId = getSnapshot().selectedWorkItemId
    const active = getSnapshot().activeProject
    if (workItemId === undefined || active === undefined) return
    const key = `${active.enterprise.id}:${active.program.id}:${String(workItemId)}`
    const visibleDetail = getSnapshot().workItemDetail
    const detail = visibleDetail?.workItemId !== undefined
      && String(visibleDetail.workItemId) === String(workItemId)
      ? visibleDetail
      : workItemDetailCache.get(key)
    if (detail === undefined) {
      const detailRequest = workItemDetailLoads.get(key)
      if (detailRequest !== undefined) {
        try {
          await detailRequest
        } catch {
          return
        }
      } else {
        await loadWorkItemDetail(workItemId)
      }
      if (isDisposed() || String(getSnapshot().selectedWorkItemId) !== String(workItemId)
        || `${getSnapshot().activeProject?.enterprise.id ?? ''}:${getSnapshot().activeProject?.program.id ?? ''}:${String(workItemId)}` !== key) return
      if (getSnapshot().workItemDetailError !== undefined) return
      return loadWorkItemDetailSection(section, force)
    }
    if (!force && (detail.loadedSections.includes(section) || detail.loadingSections.includes(section))) return
    const sectionKey = `${key}:${section}`
    let snapshot: WorkItemDetailSnapshot = {
      ...detail,
      loadingSections: [...new Set([...detail.loadingSections, section])],
      sectionErrors: { ...detail.sectionErrors, [section]: undefined },
    }
    workItemDetailCache.set(key, snapshot)
    patchState({ workItemDetail: snapshot })
    let loading = workItemDetailSectionLoads.get(sectionKey)
    if (loading === undefined || force) {
      const version = (workItemDetailSectionVersions.get(sectionKey) ?? 0) + 1
      workItemDetailSectionVersions.set(sectionKey, version)
      loading = bridge.api.getWorkItemDetailSection(active.enterprise.id, workItemId, section)
        .then(data => ({ data, version }))
      workItemDetailSectionLoads.set(sectionKey, loading)
    }
    try {
      const result = await loading
      const data = result.data
      if (workItemDetailSectionVersions.get(sectionKey) !== result.version) return
      snapshot = {
        ...(workItemDetailCache.get(key) ?? snapshot),
        ...detailSectionValue(section, data),
        loadedSections: [...new Set([...(workItemDetailCache.get(key)?.loadedSections ?? []), section])],
        loadingSections: (workItemDetailCache.get(key)?.loadingSections ?? []).filter(item => item !== section),
        sectionErrors: { ...workItemDetailCache.get(key)?.sectionErrors, [section]: undefined },
      }
      workItemDetailCache.set(key, snapshot)
      if (String(getSnapshot().selectedWorkItemId) === String(workItemId)) patchState({ workItemDetail: snapshot })
    } catch (error) {
      if (loading !== undefined && workItemDetailSectionLoads.get(sectionKey) !== loading) return
      const failure = toWorkbenchFailure(error)
      snapshot = {
        ...(workItemDetailCache.get(key) ?? snapshot),
        loadingSections: (workItemDetailCache.get(key)?.loadingSections ?? []).filter(item => item !== section),
        sectionErrors: { ...workItemDetailCache.get(key)?.sectionErrors, [section]: failure },
      }
      workItemDetailCache.set(key, snapshot)
      if (String(getSnapshot().selectedWorkItemId) === String(workItemId)) patchState({ workItemDetail: snapshot })
    } finally {
      if (workItemDetailSectionLoads.get(sectionKey) === loading) workItemDetailSectionLoads.delete(sectionKey)
    }
  }

  return {
    cachedIssuePage,
    cacheIssuePage,
    currentIssueCacheKey,
    invalidateIssueQuery: () => { issueQueryRevision += 1 },
    getIssueQueryRevision: () => issueQueryRevision,
    loadWorkItemFilterData,
    retryWorkItemFilterData,
    refreshOverviewIfCountsDrift,
    searchIssues,
    loadMoreIssues,
    loadWorkItemDetail,
    loadWorkItemDetailSection,
  }
}
