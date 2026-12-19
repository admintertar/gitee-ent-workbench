import { randomBytes } from 'node:crypto'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import { Context } from '@deepseek-ai/cordis'
import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-workspace'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import { afterEach, expect, vi } from 'vitest'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import * as Host from '../../src/index.ts'
import { workItemContextProjection } from '../../src/work-item-context.ts'
import { mockGitee, type RequestRecord } from './gitee.ts'

interface CredentialFixture {
  readonly provider: CredentialProvider
  readonly values: Map<string, string>
  readonly records: Map<string, import('@deepseek-ai/dsh-credentials').CredentialRecord>
}

/** 通过独立的内存存储和监听地址观察插件的注册、请求和释放。 */
export interface HostFixture {
  readonly context: Context
  readonly origin: string
  readonly callbackOrigin: string
  readonly desktopCookie: string | undefined
  readonly bindings: Map<string, unknown>
  readonly requests: RequestRecord[]
  readonly managerEntries: Map<string, Record<string, unknown>>
  readonly tools: Map<string, { readonly definition: Record<string, unknown>; readonly dispose: () => void }>
  readonly workItemContextStates: Map<string, { readonly contextDigest: string | null; readonly lastReminder: { readonly seq: number; readonly contextDigest: string } | null }>
  readonly proposeWorkItemReminder: (sessionId: string, messages?: readonly UserMessage[]) => Promise<{ readonly kind: 'enter'; readonly messages: readonly UserMessage[] }>
  readonly access: { owner: boolean }
  readonly credentials: CredentialFixture
  readonly upstream: ReturnType<typeof mockGitee>['upstream']
}

// 保存原生 fetch 访问本地 Host，Gitee 请求由 mockGitee 拦截。
export const localFetch = globalThis.fetch

afterEach(() => {
  vi.unstubAllGlobals()
})

/** 重启或跨端用例可显式复用同一个内存凭据库。 */
export async function credentialFixture(): Promise<CredentialFixture> {
  const values = new Map<string, string>()
  const records = new Map<string, import('@deepseek-ai/dsh-credentials').CredentialRecord>()
  const provider = {
    resolve: async (reference: string) => {
      const value = values.get(String(reference))
      return value === undefined ? undefined : { value, source: 'memory' }
    },
    describe: async (reference: string) => ({ configured: values.has(String(reference)), writable: true }),
    set: async (reference: string, value: string) => { values.set(String(reference), value) },
    unset: async (reference: string) => { values.delete(String(reference)) },
    readRecord: async (key: string) => records.get(String(key)),
    describeRecord: async (key: string) => ({ configured: records.has(String(key)), writable: true }),
    listRecords: async () => [],
    modifyRecord: async (key: string, mutate: (current: import('@deepseek-ai/dsh-credentials').CredentialRecord | undefined) => Promise<import('@deepseek-ai/dsh-credentials').CredentialRecord | undefined>) => {
      const current = records.get(String(key))
      const next = await mutate(current)
      if (next !== undefined) records.set(String(key), next)
      return next ?? current
    },
    deleteRecord: async (key: string) => { records.delete(String(key)) },
  } as CredentialProvider
  return { provider, values, records }
}

/** 启动临时 Host，调用方在测试完成后释放 context.fiber。 */
export async function boot(
  existingCredentials?: CredentialFixture,
  hostConfig: Partial<Host.Config> = {},
  options: {
    readonly desktopEntry?: string
    readonly existingBindings?: ReadonlyArray<readonly [string, unknown]>
    readonly createSession?: (request: { workspaceId: never; sessionId?: string }) => Promise<{ sessionId: string }>
  } = {},
  environment: NodeJS.ProcessEnv = {},
  desktop = false,
): Promise<HostFixture> {
  const context = new Context()
  const callbackPort = hostConfig.desktopOAuthCallbackPort ?? (20_000 + randomBytes(2).readUInt16BE(0) % 30_000)
  const resolvedHostConfig = { desktopOAuthCallbackPort: callbackPort, ...hostConfig }
  const managerEntries = new Map<string, Record<string, unknown>>()
  const tools = new Map<string, { readonly definition: Record<string, unknown>; readonly dispose: () => void }>()
  const workItemContextStates = new Map<string, { readonly contextDigest: string | null; readonly lastReminder: { readonly seq: number; readonly contextDigest: string } | null }>()
  const access = { owner: true }
  const credentials = existingCredentials ?? await credentialFixture()
  context.provide('tools', {
    register: (definition: Record<string, unknown>) => {
      const name = String(definition.name)
      const entry = { definition, dispose: () => { tools.delete(name) } }
      tools.set(name, entry)
      return entry.dispose
    },
  } as never)
  context.provide('workspaceRegistry', { list: () => [] } as never)
  context.provide('credentials', credentials.provider)
  context.provide('mcpManager', {
    register: (name: string, entry: Record<string, unknown>) => {
      managerEntries.set(name, entry)
      return () => { managerEntries.delete(name) }
    },
  } as Context['mcpManager'])
  const bindings = new Map<string, unknown>(options.existingBindings)
  context.provide('storageDomain', {
    open: async () => ({
      table: () => ({
        get: (key: string) => bindings.get(key),
        keys: () => bindings.keys(),
        put: async (key: string, value: unknown) => { bindings.set(key, value) },
        delete: async (key: string) => { bindings.delete(key) },
      }),
      close: async () => {},
    }),
  } as never)
  context.provide('sessionController', {
    create: options.createSession ?? (async () => ({ sessionId: 'session-test' })),
  } as never)
  context.provide('agents', {} as never)
  context.provide('sessionProjections', {
    register: async (definition: typeof workItemContextProjection) => ({
      stateOf: (session: { readonly id: string }) => workItemContextStates.get(String(session.id)) ?? definition.init({} as never, 0 as never),
      readerFor: (session: { readonly id: string }) => () => workItemContextStates.get(String(session.id)) ?? definition.init({} as never, 0 as never),
      dispose: async () => {},
    }),
  } as never)

  await context.plugin(WebServer, { host: '127.0.0.1', port: 0 }).await()
  const peer = {
    id: randomBytes(8).toString('hex') as PeerScope['id'],
    ctx: context,
    principal: { kind: 'owner' },
    interactions: 'none',
    signal: new AbortController().signal,
    dispose: async () => {},
  } satisfies PeerScope
  const desktopCookie = desktop ? `dsh-desktop-session=${randomBytes(32).toString('base64url')}` : undefined
  const desktopOwnerPeer = { ...peer, principal: { kind: 'owner' } } as PeerScope
  const desktopAuthentication = {
    authenticate: ({ headers }: { headers: Headers | Readonly<Record<string, string | readonly string[] | undefined>> }) => {
      const cookieHeader = headers instanceof Headers ? headers.get('cookie') ?? undefined : headers.cookie
      const cookie = Array.isArray(cookieHeader) ? cookieHeader[0] : cookieHeader
      return desktop && cookie === desktopCookie ? { peer: desktopOwnerPeer } : { rejection: 401 }
    },
  }
  context.provide('connection.authentication', desktopAuthentication as never)
  context.on('webserver/authorize', (request) => {
    const fetchSite = Array.isArray(request.headers['sec-fetch-site'])
      ? request.headers['sec-fetch-site'][0]
      : request.headers['sec-fetch-site']
    if (fetchSite === 'cross-site') return { kind: 'deny', status: 403 }
    if (!access.owner) return { kind: 'deny', status: 403 }
    const cookie = Array.isArray(request.headers.cookie) ? request.headers.cookie[0] : request.headers.cookie
    return { kind: 'allow', peer: desktopCookie !== undefined && cookie === desktopCookie ? desktopOwnerPeer : peer }
  })

  const { requests, upstream } = mockGitee()

  // 仅在注册插件时模拟 Desktop，确保失败路径也还原进程状态。
  const previousElectronRunAsNode = process.env.ELECTRON_RUN_AS_NODE
  const previousArgv = process.argv[1]
  const electronRunAsNode = desktop ? '1' : environment.ELECTRON_RUN_AS_NODE
  if (electronRunAsNode === undefined) delete process.env.ELECTRON_RUN_AS_NODE
  else process.env.ELECTRON_RUN_AS_NODE = electronRunAsNode
  if (desktop) process.argv[1] = options.desktopEntry ?? '/opt/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js'
  try {
    await context.plugin(Host, resolvedHostConfig).await()
  } finally {
    if (previousElectronRunAsNode === undefined) delete process.env.ELECTRON_RUN_AS_NODE
    else process.env.ELECTRON_RUN_AS_NODE = previousElectronRunAsNode
    if (previousArgv === undefined) delete process.argv[1]
    else process.argv[1] = previousArgv
  }
  const proposeWorkItemReminder = async (sessionId: string, messages: readonly UserMessage[] = []) => context.waterfall('agent/pre-step', {
    agent: { session: { id: sessionId } },
    turn: 1,
    step: 1,
    signal: new AbortController().signal,
    modelSelection: { provider: 'mock', model: 'mock' },
  } as never, () => Promise.resolve({ kind: 'enter' as const, messages: [...messages] }))
  return { context, origin: context.webServer.getOrigin(), callbackOrigin: `http://127.0.0.1:${String(callbackPort)}`, desktopCookie, bindings, requests, managerEntries, tools, workItemContextStates, proposeWorkItemReminder, access, credentials, upstream }
}

export async function requestJson<T>(url: string, init: RequestInit = {}): Promise<{ readonly response: Response; readonly value: T }> {
  const response = await localFetch(url, { redirect: 'manual', ...init })
  return { response, value: await response.json() as T }
}

/** 走完本地 OAuth 回调并取出后续请求使用的会话 Cookie。 */
export async function authorize(fixture: HostFixture): Promise<string> {
  const start = await requestJson<{ authorizationUrl: string; redirectUri: string }>(
    `${fixture.origin}/gitee-ent-workbench/api/oauth/start`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clientId: 'client-id-fixture', clientSecret: 'client-secret-fixture' }),
    },
  )
  expect(start.response.status).toBe(200)
  expect(start.value.redirectUri).toBe(`${fixture.callbackOrigin}/gitee-ent-workbench/oauth/callback`)
  const state = new URL(start.value.authorizationUrl).searchParams.get('state')
  expect(state).toBeTruthy()
  expect(start.response.headers.get('set-cookie')).toBeNull()

  const callback = await localFetch(`${fixture.callbackOrigin}/gitee-ent-workbench/oauth/callback?state=${encodeURIComponent(state!)}&code=oauth-code-fixture`, {
    redirect: 'manual',
  })
  expect(callback.status).toBe(200)
  expect(callback.headers.get('content-type')).toContain('text/html')
  expect(await callback.text()).toContain(`${fixture.origin}/?gitee-ent-workbench=oauth-success`)
  const sessionCookie = callback.headers.getSetCookie().find(cookie => cookie.startsWith('gitee_ent_workbench_session='))
  expect(sessionCookie).toBeTruthy()
  return sessionCookie!.split(';', 1)[0]!
}
