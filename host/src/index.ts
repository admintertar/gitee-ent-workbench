/** Gitee Enterprise workbench Host routes and Gitee MCP registration. */

import { tmpdir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { createOAuthRuntime } from './oauth/runtime.ts'
import { registerApiRoutes } from './routes/api.ts'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-mcp-manager'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-llm'
import { defineTool, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-session-projection'
import { configureRepositorySshAgent, ensureRepository, inspectRepository } from './repository-git.ts'
import type { RepositoryState } from './repository-git.ts'
import { createGiteeSshAgent, readGiteeSshKey } from './ssh-key.ts'
import { workItemSessionDomain } from './work-item-sessions.ts'
import { createWorkItemContextPreStep, workItemContextProjection } from './work-item-context.ts'
import { name, inject, Config, MCP_SERVER_NAME, WORK_ITEM_DRAFT_TTL_MS, WORK_ITEM_DRAFT_CLEANUP_INTERVAL_MS } from './config.ts'

/** Cordis function-plugin name. */
export { name, inject, Config }
export type { Config as WorkbenchConfig } from './config.ts'
export { WORK_ITEM_DRAFT_TTL_MS, WORK_ITEM_DRAFT_CLEANUP_INTERVAL_MS }

/** Register OAuth, Gitee data, and Gitee MCP integration for the plugin lifetime. */
export async function apply(ctx: Context, config: Config): Promise<void> {
  let activeSshAgent: Awaited<ReturnType<typeof createGiteeSshAgent>> | undefined
  let activeSshPublicKey: string | undefined
  let sshAgentRefresh: Promise<void> = Promise.resolve()
  let closed = false
  const stopSshAgent = async (): Promise<void> => {
    if (activeSshAgent === undefined) return
    const agent = activeSshAgent
    activeSshAgent = undefined
    activeSshPublicKey = undefined
    await agent.close()
  }
  const storageDomain = (ctx as Context & {
    storageDomain: { open(spec: typeof workItemSessionDomain): Promise<Domain<typeof workItemSessionDomain>> }
  }).storageDomain
  const sessionBindings = await storageDomain.open(workItemSessionDomain)
  ctx.effect(() => () => { void sessionBindings.close() }, 'gitee-ent-workbench: work item session bindings')
  const bindings = sessionBindings.table('bindings')
  const refreshSshAgent = (): Promise<void> => {
    const operation = sshAgentRefresh.then(async () => {
      if (closed) return
      const key = await readGiteeSshKey(ctx)
      if (key === undefined) {
        await stopSshAgent()
        return
      }
      if (activeSshAgent !== undefined && activeSshPublicKey === key.publicKey) return
      await stopSshAgent()
      activeSshAgent = await createGiteeSshAgent(key)
      activeSshPublicKey = key.publicKey
    })
    sshAgentRefresh = operation.catch(() => {})
    return operation
  }
  const ensureSshAgent = async () => {
    if (activeSshAgent === undefined) await refreshSshAgent()
    if (activeSshAgent === undefined) throw new Error('Gitee SSH agent is unavailable')
    return activeSshAgent
  }
  const prepareRepositories = async (root: string, fullPaths: readonly string[], signal: AbortSignal): Promise<{
    readonly repositories: RepositoryState[]
    readonly sshIdentityConfigured: boolean
  }> => {
    const sshKey = await readGiteeSshKey(ctx)
    const sshAgent = sshKey === undefined ? undefined : await ensureSshAgent()
    const inspected: RepositoryState[] = []
    for (const fullPath of fullPaths) {
      signal.throwIfAborted()
      inspected.push(await inspectRepository(root, fullPath))
    }
    if (inspected.some(repository => repository.status === 'conflict')) {
      return { repositories: inspected, sshIdentityConfigured: sshKey !== undefined }
    }
    const repositories: RepositoryState[] = []
    for (const repository of inspected) {
      signal.throwIfAborted()
      const ready = repository.status === 'ready'
        ? repository
        : await ensureRepository(root, repository.fullPath, signal, sshAgent?.socketPath)
      if (sshAgent !== undefined && ready.status !== 'conflict') {
        await configureRepositorySshAgent(ready, sshAgent.socketPath)
      }
      repositories.push(ready)
    }
    return { repositories, sshIdentityConfigured: sshKey !== undefined }
  }
  try {
    await refreshSshAgent()
  } catch (error) {
    ctx.logger.warn('Gitee SSH agent initialization failed, continuing without SSH integration: %s', String(error))
  }
  ctx.effect(() => () => {
    closed = true
    return stopSshAgent()
  }, 'gitee-ent-workbench: SSH agent')
  ctx.on('credentials/record-updated', (key: string) => {
    if (key === 'gitee-ent-workbench/ssh-key') void refreshSshAgent().catch(error => ctx.logger.warn('Gitee SSH agent update failed: %s', String(error)))
  })
  const workItemContextProjectionHandle = await ctx.sessionProjections.register(workItemContextProjection)
  ctx.effect(() => () => { void workItemContextProjectionHandle.dispose() }, 'gitee-ent-workbench: work item reminder projection')
  const workItemSessionQueues = new Map<string, Promise<void>>()
  const workItemIdentityQueues = new Map<string, Promise<void>>()
  const acquireQueue = async (queues: Map<string, Promise<void>>, key: string): Promise<() => void> => {
    const previous = queues.get(key) ?? Promise.resolve()
    let release!: () => void
    const queued = new Promise<void>((resolve) => { release = resolve })
    const chain = previous.then(() => queued)
    queues.set(key, chain)
    await previous
    return () => {
      release()
      if (queues.get(key) === chain) queues.delete(key)
    }
  }
  const isExpiredDraft = (record: { readonly active?: boolean; readonly updatedAt: string }, now = Date.now()): boolean =>
    record.active === false && now - Date.parse(record.updatedAt) >= WORK_ITEM_DRAFT_TTL_MS
  const cleanupExpiredDrafts = async (): Promise<void> => {
    const now = Date.now()
    const candidates = [...bindings.keys()].flatMap(key => {
      const record = bindings.get(key)
      return record !== undefined && isExpiredDraft(record, now) ? [{ key, record }] : []
    })
    for (const { key, record } of candidates) {
      const release = await acquireQueue(workItemSessionQueues, record.sessionId)
      try {
        const current = bindings.get(key)
        if (current?.active === false
          && current.updatedAt === record.updatedAt
          && current.draftId === record.draftId
          && isExpiredDraft(current)) {
          await bindings.delete(key)
        }
      } finally {
        release()
      }
    }
  }
  await cleanupExpiredDrafts()
  const draftCleanupTimer = setInterval(() => {
    void cleanupExpiredDrafts().catch(error => {
      console.error('Gitee work item draft cleanup failed:', error)
    })
  }, WORK_ITEM_DRAFT_CLEANUP_INTERVAL_MS)
  draftCleanupTimer.unref()
  ctx.effect(() => () => clearInterval(draftCleanupTimer), 'gitee-ent-workbench: work item draft leases')
  ctx.on('agent/pre-step', createWorkItemContextPreStep({
    getBinding: sessionId => {
      const records = [...bindings.keys()]
        .map(key => bindings.get(key))
        .filter((binding): binding is NonNullable<typeof binding> => binding?.sessionId === sessionId)
        .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
      const record = records.find(binding => binding.active !== false)
        ?? records.find(binding => binding.active === false && Date.now() - Date.parse(binding.updatedAt) < WORK_ITEM_DRAFT_TTL_MS)
      return record
    },
    projectionState: agent => workItemContextProjectionHandle.stateOf(agent.session),
    prepareRepositories: async (agent, record, signal) => {
      const workspace = ctx.workspaceRegistry.list().find(entry => entry.sessionIds.includes(agent.session.id))
      const root = workspace?.path ?? agent.session.header.cwd
      if (root === undefined) return { paths: [], error: '当前会话没有有效的本地工作区路径。' }
      try {
        const prepared = await prepareRepositories(root, record.repositoryPaths, signal)
        const conflict = prepared.repositories.find(repository => repository.status === 'conflict')
        if (conflict !== undefined) {
          return {
            paths: [conflict.fullPath + ' → ' + conflict.path + '（目录冲突）'],
            error: '本地路径已有其他内容，插件没有覆盖。请检查该目录后再运行代码工作。',
          }
        }
        return {
          paths: prepared.repositories.map(repository => repository.fullPath + ' → ' + repository.path + '（'
            + (repository.status === 'cloned' ? '已克隆' : '已就绪') + '）'),
          ...(prepared.sshIdentityConfigured ? { sshIdentityConfigured: true } : {}),
        }
      } catch {
        if (signal.aborted) throw signal.reason
        return { paths: [], error: '克隆 Gitee 仓库失败。请检查本机 Git、SSH 公钥和 Gitee 仓库访问权限。' }
      }
    },
  }))
  ctx.tools.register(defineTool({
    name: 'ensure_work_item_repositories',
    description: 'Check linked repositories for the current Gitee work-item session and clone any missing repositories over SSH into the current DSH Workspace repo/ directory. When the Gitee SSH key is configured, linked repository Git operations use that Host-managed identity. Reuse matching checkouts and report conflicts. Never ask for or use OAuth or MCP API tokens as Git credentials. Report SSH setup problems to the user.',
    parameters: {},
    output: {
      schema: {
        type: 'object', additionalProperties: false, properties: {
          repositories: { type: 'array', required: true, items: {
            type: 'object', additionalProperties: false, properties: {
              fullPath: { type: 'string', required: true }, path: { type: 'string', required: true },
              status: { type: 'string', required: true, enum: ['missing', 'ready', 'cloned', 'conflict'] },
            },
          } },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value.repositories) }],
    },
    async execute(_args, exec) {
      if (exec.agent === undefined) throw new ToolContextUnavailableError('当前工具需要工作项 Agent 会话。')
      const record = [...bindings.keys()]
        .map(key => bindings.get(key))
        .find(binding => binding !== undefined && binding.sessionId === exec.agent?.session.id && binding.active !== false)
      if (record === undefined || !record.repositoryPaths?.length) return { repositories: [] }
      const workspace = ctx.workspaceRegistry.list().find(entry => entry.sessionIds.includes(exec.agent!.session.id))
      const root = workspace?.path ?? exec.agent.session.header.cwd
      if (root === undefined) throw new Error('当前会话没有有效的 DSH Workspace 工作目录。')
      const prepared = await prepareRepositories(root, record.repositoryPaths, exec.signal)
      return { repositories: prepared.repositories }
    },
  }))
  const oauthRuntime = await createOAuthRuntime(ctx, config)
  oauthRuntime.registerCallbacks()

  ctx.effect(() => ctx.mcpManager.register(MCP_SERVER_NAME, {
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@gitee/mcp-gitee-ent'],
    // Keep npm exec outside the DSH workspace: its vendor CLAUDE.md symlink is treated as a broken workspace package.
    cwd: tmpdir(),
    env: { GITEE_ENT_MCP_ACCESS_TOKEN: '${credential:GITEE_ENT_MCP_ACCESS_TOKEN}' },
    toolLoading: 'on-demand',
  }), `gitee-ent-workbench: MCP ${MCP_SERVER_NAME}`)

  ctx.effect(() => registerApiRoutes({
    ctx,
    sessionBindings,
    bindings,
    workItemSessionQueues,
    workItemIdentityQueues,
    acquireQueue,
    cleanupExpiredDrafts,
    ensureSshAgent,
    flows: oauthRuntime.flows,
    sessions: oauthRuntime.sessions,
    get desktopOAuthResult() { return oauthRuntime.desktopOAuthResult },
    set desktopOAuthResult(value) { oauthRuntime.desktopOAuthResult = value },
    sharedCallbackOrigin: oauthRuntime.sharedCallbackOrigin,
    secureCookie: oauthRuntime.secureCookie,
    sessionFor: oauthRuntime.sessionFor,
    requireSession: oauthRuntime.requireSession,
    requireMcpToken: oauthRuntime.requireMcpToken,
    sessionCookieRenewal: oauthRuntime.sessionCookieRenewal,
    isDesktopRequest: oauthRuntime.isDesktopRequest,
    ensureSharedCallbackServer: oauthRuntime.ensureSharedCallbackServer,
    refreshSession: oauthRuntime.refreshSession,
    persistSessions: oauthRuntime.persistSessions,
  }), 'gitee-ent-workbench: API routes')
}
