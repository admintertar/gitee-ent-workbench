/** Normalize repository references and run Git operations with scoped SSH credentials. */
import { execFile } from 'node:child_process'
import { lstat, mkdir, mkdtemp, rename, rm, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const pending = new Map<string, Promise<RepositoryState>>()

export interface RepositoryState {
  readonly fullPath: string
  readonly path: string
  readonly status: 'missing' | 'ready' | 'cloned' | 'conflict'
}

/** Validate the raw path before any URL parser can collapse dot segments. */
export function normalizeRepositoryPath(value: string): string | undefined {
  const path = value.replace(/^(?:git@gitee\.com:|(?:ssh:\/\/git@|https:\/\/)gitee\.com\/)/iu, '')
    .replace(/\/$/u, '').replace(/\.git$/iu, '')
  const segments = path.split('/')
  if (segments.length < 2 || /\.git$/iu.test(path)) return undefined
  if (segments.some(segment => !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/u.test(segment) || segment.endsWith('.'))) return undefined
  return path
}

// Ignore ambient Git configuration and service tokens. When configured, the
// plugin's signing-only agent is selected explicitly for this Gitee checkout.
function gitEnvironment(sshAgentSocket?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_ALLOW_PROTOCOL: 'ssh',
    GIT_SSH_COMMAND: sshCommand(sshAgentSocket),
  }
  for (const key of ['PATH', 'HOME', 'SSH_AUTH_SOCK', 'TMPDIR', 'TEMP', 'TMP', 'SYSTEMROOT', 'USERPROFILE']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return env
}

function shellQuote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'"
}

function sshCommand(sshAgentSocket?: string): string {
  return [
    ...(sshAgentSocket === undefined ? [] : ['env', 'SSH_AUTH_SOCK=' + shellQuote(sshAgentSocket)]),
    'ssh',
    '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15',
  ].join(' ')
}

/** Make the generated Host identity persist for ordinary Git commands in this checkout. */
export async function configureRepositorySshAgent(state: RepositoryState, sshAgentSocket: string): Promise<void> {
  const [repositoryPath, socketInfo] = await Promise.all([realpath(state.path), lstat(sshAgentSocket)])
  if (repositoryPath !== resolve(state.path) || !socketInfo.isSocket()) {
    throw new Error('Gitee SSH 仓库或 agent socket 路径无效。')
  }
  const url = 'git@gitee.com:' + state.fullPath + '.git'
  try {
    await run('git', ['config', '--local', 'remote.origin.url', url], {
      cwd: state.path, env: gitEnvironment(), timeout: 10_000,
    })
    await run('git', ['config', '--local', 'core.sshCommand', sshCommand(sshAgentSocket)], {
      cwd: state.path, env: gitEnvironment(), timeout: 10_000,
    })
  } catch {
    throw new Error('无法为本地仓库配置 Gitee SSH 身份。')
  }
}

async function entry(path: string) {
  try {
    return await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw new Error('无法检查本地仓库，请确认工作区目录权限。')
  }
}

async function matchesOrigin(path: string, fullPath: string): Promise<boolean> {
  if (!(await entry(join(path, '.git')))?.isDirectory()
    || !(await entry(join(path, '.git', 'config')))?.isFile()) return false
  try {
    const { stdout } = await run('git', ['--git-dir=.git', 'config', '--local', '--no-includes', '--get-all', 'remote.origin.url'], {
      cwd: path, env: gitEnvironment(), timeout: 10_000,
    })
    const origin = stdout.trimEnd()
    return /^(?:git@|ssh:\/\/|https:\/\/)/iu.test(origin) && normalizeRepositoryPath(origin) === fullPath
  } catch {
    return false
  }
}

/** Report the expected destination without creating or updating anything. */
export async function inspectRepository(root: string, fullPath: string): Promise<RepositoryState> {
  const normalized = normalizeRepositoryPath(fullPath)
  if (!isAbsolute(root) || !normalized) throw new Error('无效的工作区或 Gitee 仓库路径。')
  const base = resolve(root, 'repo')
  const path = join(base, basename(normalized))
  const state = { fullPath: normalized, path }
  if (!(await entry(resolve(root)))?.isDirectory()) throw new Error('请先配置有效的本地工作区目录。')
  // lstat refuses symlinks at each directory boundary, including broken links.
  const parent = await entry(base)
  if (!parent) return { ...state, status: 'missing' }
  if (!parent.isDirectory()) return { ...state, status: 'conflict' }
  const target = await entry(path)
  if (!target) return { ...state, status: 'missing' }
  const ready = target.isDirectory() && await matchesOrigin(path, normalized)
  return { ...state, status: ready ? 'ready' : 'conflict' }
}

async function cloneRepository(root: string, state: RepositoryState, signal?: AbortSignal, sshAgentSocket?: string): Promise<RepositoryState> {
  const base = dirname(state.path)
  let temp: string | undefined
  try {
    await mkdir(base, { recursive: true })
    const current = await inspectRepository(root, state.fullPath)
    if (current.status !== 'missing') return current
    temp = await mkdtemp(join(base, '.gitee-clone-'))
    const url = 'git@gitee.com:' + state.fullPath + '.git'
    await run('git', ['clone', '--quiet', '--origin', 'origin', '--', url, '.'], {
      cwd: temp, env: gitEnvironment(sshAgentSocket), timeout: 300_000, signal,
    })
    if (!await matchesOrigin(temp, state.fullPath)) throw new Error('invalid origin')
    if (sshAgentSocket !== undefined) {
      await configureRepositorySshAgent({ ...state, path: temp }, sshAgentSocket)
    }
    const latest = await inspectRepository(root, state.fullPath)
    if (latest.status !== 'missing') return latest
    signal?.throwIfAborted()
    await rename(temp, state.path)
    temp = undefined
    return { ...state, status: 'cloned' }
  } catch {
    signal?.throwIfAborted()
    throw new Error('克隆失败，请检查 Git、工作区写权限、仓库访问权限及 Gitee SSH 主机指纹，并在「Gitee 账号与设置」配置 SSH 公钥。')
  } finally {
    if (temp) await rm(temp, { recursive: true, force: true })
  }
}

/** Serialize by destination, including different namespaces with the same short name. */
export async function ensureRepository(root: string, fullPath: string, signal?: AbortSignal, sshAgentSocket?: string): Promise<RepositoryState> {
  signal?.throwIfAborted()
  const state = await inspectRepository(root, fullPath)
  if (state.status !== 'missing') {
    if (state.status === 'ready' && sshAgentSocket !== undefined) await configureRepositorySshAgent(state, sshAgentSocket)
    return state
  }
  const active = pending.get(state.path)
  if (active) {
    await active.catch(() => undefined)
    return ensureRepository(root, fullPath, signal, sshAgentSocket)
  }
  const operation = cloneRepository(root, state, signal, sshAgentSocket)
  pending.set(state.path, operation)
  try {
    return await operation
  } finally {
    pending.delete(state.path)
  }
}
