/** Handle session bindings and draft leases for Gitee work items. */
import { createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { normalizeRepositoryPath } from '../repository-git.ts'
import { workItemSessionDomain, workItemSessionKey, workItemSessionSummarySchema, type WorkItemSession } from '../work-item-sessions.ts'
import { MAX_WORK_ITEM_CONTEXT_BYTES } from '../work-item-context.ts'
import { parseIdentifier } from '../http/parsing.ts'
import { readJson, sendError, sendJson } from '../http/responses.ts'

type RouteUrl = URL

interface BindingTable {
  keys(): IterableIterator<string>
  get(key: string): WorkItemSession | undefined
  put(key: string, value: WorkItemSession): Promise<void>
  delete(key: string): Promise<boolean>
}

export interface WorkItemRouteRuntime {
  readonly ctx: Context
  readonly sessionBindings: Domain<typeof workItemSessionDomain>
  readonly bindings: BindingTable
  readonly workItemSessionQueues: Map<string, Promise<void>>
  readonly workItemIdentityQueues: Map<string, Promise<void>>
  readonly acquireQueue: (queues: Map<string, Promise<void>>, key: string) => Promise<() => void>
  readonly cleanupExpiredDrafts: () => Promise<void>
}

/** Handle session binding and draft routes while reusing Host-owned lease queues. */
export async function handleWorkItemSessionRoute(
  runtime: WorkItemRouteRuntime,
  request: IncomingMessage,
  response: ServerResponse,
  segments: readonly string[],
  requestUrl: RouteUrl,
): Promise<boolean> {
  // Keep creation, activation, and deletion serialized per work item/session pair.
  const { ctx, sessionBindings, bindings, workItemSessionQueues, workItemIdentityQueues, acquireQueue, cleanupExpiredDrafts } = runtime
  if (request.method === 'GET' && segments.length === 3 && segments[0] === 'enterprises'
    && segments[2] === 'work-item-sessions') {
    await cleanupExpiredDrafts()
    const enterpriseId = parseIdentifier(segments[1] ?? '')
    const programId = parseIdentifier(requestUrl.searchParams.get('program_id') ?? '')
    if (enterpriseId === undefined || programId === undefined) {
      sendError(response, 400, 'invalid-project', '企业和项目 ID 必须有效。')
      return true
    }
    const bindings = [...sessionBindings.table('bindings').keys()]
      .map(key => sessionBindings.table('bindings').get(key))
      .filter((record): record is NonNullable<typeof record> => record !== undefined
        && record.active !== false
        && record.enterpriseId === enterpriseId && record.programId === programId)
      .map(record => ({
        workItemId: record.workItemId,
        sessionId: record.sessionId,
        repositoryPaths: record.repositoryPaths,
        ...(record.summary === undefined ? {} : { summary: record.summary }),
      }))
    sendJson(response, 200, { bindings })
    return true
  }

  if ((request.method === 'POST' || request.method === 'DELETE')
    && segments.length === 1 && segments[0] === 'work-item-session') {
    const body = await readJson(request)
    const enterpriseId = parseIdentifier(String(body?.enterpriseId ?? ''))
    const programId = parseIdentifier(String(body?.programId ?? ''))
    const workItemId = typeof body?.workItemId === 'number' || typeof body?.workItemId === 'string'
      ? body.workItemId
      : undefined
    if (enterpriseId === undefined || programId === undefined || workItemId === undefined || String(workItemId).length === 0) {
      sendError(response, 400, 'invalid-work-item', '企业、项目和工作项 ID 必须有效。')
      return true
    }
    let sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
    const draftId = typeof body?.draftId === 'string' ? body.draftId.trim() || undefined : undefined
    const discard = request.method === 'DELETE'
    if (discard && (!sessionId || !draftId)) {
      sendError(response, 400, 'invalid-work-item-draft', '取消工作项草稿需要有效的会话和草稿 ID。')
      return true
    }
    const activate = body?.activate !== false
    const workspaceId = typeof body?.workspaceId === 'string' ? body.workspaceId.trim() : ''
    const summaryResult = body?.summary === undefined ? undefined : workItemSessionSummarySchema.safeParse(body.summary)
    if (summaryResult && !summaryResult.success) {
      sendError(response, 400, 'invalid-work-item-summary', '工作项摘要字段无效。')
      return true
    }
    const summary = summaryResult?.data
    const rawRepositoryPaths = body?.repositoryPaths
    const repositoryPathList = rawRepositoryPaths === undefined ? undefined
      : Array.isArray(rawRepositoryPaths) && rawRepositoryPaths.every((path): path is string => typeof path === 'string')
        ? rawRepositoryPaths.map(normalizeRepositoryPath)
        : undefined
    if (rawRepositoryPaths !== undefined && (repositoryPathList === undefined
      || repositoryPathList.some(path => path === undefined))) {
      sendError(response, 400, 'invalid-repository-paths', '关联仓库路径无效。')
      return true
    }
    const repositoryPaths = repositoryPathList?.filter((path): path is string => path !== undefined)
    const savedContext = typeof body?.context === 'string' ? body.context : undefined
    if (!discard && savedContext !== undefined && Buffer.byteLength(savedContext, 'utf8') > MAX_WORK_ITEM_CONTEXT_BYTES) {
      sendError(response, 400, 'invalid-work-item-context', '工作项上下文不能超过 16 KiB。')
      return true
    }
    if (!discard && !workspaceId) {
      sendError(response, 400, 'workspace-required', '创建工作项会话需要有效的 DSH Workspace。')
      return true
    }
    let key = workItemSessionKey(enterpriseId, programId, workItemId, sessionId)
    let releaseIdentity: (() => void) | undefined
    let releaseSession: (() => void) | undefined
    try {
      if (!sessionId) {
        const identityKey = `${enterpriseId}:${programId}:${String(workItemId)}`
        releaseIdentity = await acquireQueue(workItemIdentityQueues, identityKey)
        // Older clients and records used a work-item-only key.
        const legacyKey = workItemSessionKey(enterpriseId, programId, workItemId)
        const legacy = bindings.get(legacyKey)
        if (legacy !== undefined) {
          sessionId = legacy.sessionId
          key = legacyKey
        } else {
          const requestedSessionId = `gitee-workitem-${createHash('sha256').update(legacyKey).digest('hex')}`
          const requestedKey = workItemSessionKey(enterpriseId, programId, workItemId, requestedSessionId)
          const existing = bindings.get(requestedKey)
          if (existing !== undefined) {
            sessionId = existing.sessionId
            key = requestedKey
          } else {
            const sessionController = (ctx as Context & {
              sessionController: { create(request: { workspaceId: never; sessionId?: string }): Promise<{ sessionId: string }> }
            }).sessionController
            const created = await sessionController.create({
              workspaceId: workspaceId as never,
              sessionId: requestedSessionId,
            })
            sessionId = created.sessionId
            key = workItemSessionKey(enterpriseId, programId, workItemId, sessionId)
          }
        }
      }
      releaseSession = await acquireQueue(workItemSessionQueues, sessionId)
      const existing = bindings.get(key)
      if (discard) {
        if (existing?.active === false && existing.draftId === draftId) {
          await bindings.delete(key)
        }
        sendJson(response, 200, { ok: true })
        return true
      }
      const bindingFields = {
        active: activate,
        draftId: activate ? undefined : draftId,
        ...(savedContext === undefined ? {} : { context: savedContext }),
        ...(summary === undefined ? {} : { summary }),
        ...(repositoryPaths === undefined ? {} : { repositoryPaths }),
        updatedAt: new Date().toISOString(),
      }
      if (existing !== undefined) {
        if (existing.active === false) await bindings.put(key, { ...existing, ...bindingFields })
        else if (repositoryPaths !== undefined) await bindings.put(key, { ...existing, repositoryPaths })
        sendJson(response, 200, { sessionId: existing.sessionId, existing: true })
        return true
      }
      if (!activate) {
        for (const existingKey of bindings.keys()) {
          const record = bindings.get(existingKey)
          if (record?.sessionId === sessionId && record.active === false) {
            await bindings.delete(existingKey)
          }
        }
      }
      await bindings.put(key, {
        enterpriseId,
        programId,
        workItemId,
        sessionId,
        ...(repositoryPaths === undefined ? {} : { repositoryPaths }),
        ...bindingFields,
      })
      sendJson(response, 200, { sessionId, existing: false })
      return true
    } catch (error) {
      console.error('Gitee work item session binding failed:', error)
      throw error
    } finally {
      releaseSession?.()
      releaseIdentity?.()
    }
  }
  return false
}
