import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureRepository, inspectRepository, normalizeRepositoryPath } from '../src/repository-git.ts'

const fullPath = 'ai-play-store/zw-store-control'
const url = 'git@gitee.com:ai-play-store/zw-store-control.git'
const httpsUrl = 'https://gitee.com/ai-play-store/zw-store-control.git'

it('accepts only Gitee paths and clone URLs without embedded credentials', () => {
  for (const value of [fullPath, url, httpsUrl, 'ssh://git@gitee.com/' + fullPath + '.git']) {
    expect(normalizeRepositoryPath(value)).toBe(fullPath)
  }
  expect(normalizeRepositoryPath('team/group/repo')).toBe('team/group/repo')
  for (const value of [
    'repo', '/tmp/repo', 'org/../other', 'org/.git', 'org/./test', 'org/%2e%2e/repo', '--flag/name',
    'https://user:token@gitee.com/team/repo', 'https://example.com/team/repo', 'git@gitee.com.evil:team/repo',
    'https://gitee.com/team/repo?token=value', 'org/a;b', 'org/a\nb', 'org/a\\b',
  ]) expect(normalizeRepositoryPath(value)).toBeUndefined()
})

describe('local Gitee checkout', () => {
  let root: string
  let target: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'gitee workbench-'))
    target = join(root, 'repo', 'zw-store-control')
    vi.stubEnv('PATH', root + delimiter + process.env.PATH)
    vi.stubEnv('GIT_CONFIG_GLOBAL', process.platform === 'win32' ? 'NUL' : '/dev/null')
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })

  it('reports a missing checkout without writing and preserves unrelated files', async () => {
    expect(await inspectRepository(root, fullPath)).toEqual({ path: target, fullPath, status: 'missing' })
    expect(await readdir(root)).toEqual([])
    await mkdir(target, { recursive: true })
    await writeFile(join(target, 'local'), 'untouched')
    expect((await ensureRepository(root, fullPath)).status).toBe('conflict')
    expect(await readFile(join(target, 'local'), 'utf8')).toBe('untouched')
  })

  it('recognizes matching HTTPS origins and refuses namespace collisions', async () => {
    execFileSync('git', ['init', '-q', target])
    execFileSync('git', ['-C', target, 'remote', 'add', 'origin', httpsUrl])
    expect((await ensureRepository(root, fullPath)).status).toBe('ready')
    expect((await ensureRepository(root, 'other/zw-store-control')).status).toBe('conflict')
  })

  it.skipIf(process.platform === 'win32')('refuses symlinks at either destination boundary', async () => {
    await symlink(root, join(root, 'repo'))
    expect((await ensureRepository(root, fullPath)).status).toBe('conflict')
    await rm(join(root, 'repo'))
    await mkdir(join(root, 'repo'))
    await symlink(root, target)
    expect((await ensureRepository(root, fullPath)).status).toBe('conflict')
  })

  it.skipIf(process.platform === 'win32')('clones once via a local SSH stand-in and reuses the dirty worktree', async () => {
    const source = join(root, 'source')
    execFileSync('git', ['init', '-q', source])
    await writeFile(join(source, 'file'), 'original')
    execFileSync('git', ['-C', source, 'add', 'file'])
    execFileSync('git', ['-C', source, '-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'test'])
    await writeFile(join(root, 'ssh'), [
      '#!/bin/sh',
      'test "$GIT_TERMINAL_PROMPT" = 0 || exit 1',
      'test -z "$GITEE_ENT_MCP_ACCESS_TOKEN" || exit 1',
      'exec git-upload-pack "$(dirname "$0")/source"',
    ].join('\n'), { mode: 0o700 })
    vi.stubEnv('GITEE_ENT_MCP_ACCESS_TOKEN', 'placeholder')
    const pair = await Promise.all([ensureRepository(root, fullPath), ensureRepository(root, fullPath)])
    expect(pair.map(state => state.status).sort()).toEqual(['cloned', 'ready'])
    expect(await readFile(join(target, 'file'), 'utf8')).toBe('original')
    expect(execFileSync('git', ['-C', target, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim()).toBe(url)
    await writeFile(join(target, 'file'), 'local')
    expect((await ensureRepository(root, fullPath)).status).toBe('ready')
    expect(await readFile(join(target, 'file'), 'utf8')).toBe('local')
    expect(await readdir(join(root, 'repo'))).toEqual(['zw-store-control'])
  })

  it.skipIf(process.platform === 'win32')('cleans up failed clones and hides raw SSH errors', async () => {
    await writeFile(join(root, 'ssh'), '#!/bin/sh\necho sensitive >&2\nexit 1\n', { mode: 0o700 })
    const result = ensureRepository(root, fullPath)
    await expect(result).rejects.toThrow('SSH 公钥')
    await expect(result).rejects.not.toThrow('sensitive')
    expect(await readdir(join(root, 'repo'))).toEqual([])
  })
})
