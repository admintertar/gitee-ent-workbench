import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, join } from 'node:path'

const source = process.argv[2]
const { RUNNER_TEMP, PLUGIN_REPO, PLUGIN_SHA } = process.env
const plugin = 'gitee-ent-workbench'
assert.ok(source === 'local' || source === 'github')
const tools = join(RUNNER_TEMP, 'tools', 'node_modules')
const cli = join(tools, '@deepseek-ai', 'dsh', 'lib', 'bin.js')
const home = mkdtempSync(join(RUNNER_TEMP, 'dsh-smoke-'))
const profile = join(home, 'profiles', 'web')

// 直接执行已发布的 CLI 入口，避免 Windows 的 .cmd 包装器重新解析路径。
function dsh(args, capture = false) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    env: {
      ...process.env,
      PATH: join(tools, '.bin') + delimiter + process.env.PATH,
      DSH_HOME: home,
    },
    encoding: 'utf8',
    stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
  })
  if (result.error) throw result.error
  assert.equal(result.status, 0, 'DSH 命令失败 ' + args.join(' '))
  return result.stdout
}

// 在全新 profile 中仅允许当前提交对应的 Git 源码包运行 prepare。
function githubSpec() {
  assert.match(PLUGIN_REPO, /^[\w.-]+\/[\w.-]+$/)
  assert.match(PLUGIN_SHA, /^[a-f0-9]{40}$/)
  dsh(['plugin', '--profile', 'web', 'version-exemptions'])
  const archive = `https://codeload.github.com/${PLUGIN_REPO}/tar.gz/${PLUGIN_SHA}`
  appendFileSync(join(profile, 'pnpm-workspace.yaml'), `\nallowBuilds:\n  ${plugin}@${archive}: true\n`)
  return `github:${PLUGIN_REPO}#${PLUGIN_SHA}`
}

try {
  const spec = source === 'github' ? githubSpec() : process.cwd()
  dsh(['plugin', '--profile', 'web', 'add', spec])

  // 从用户安装位置解析两个入口，避免错误地验证 CI checkout 中的产物。
  const manifest = join(profile, 'package.json')
  const { dependencies, dsh: settings } = JSON.parse(readFileSync(manifest, 'utf8'))
  assert.ok(dependencies[plugin], 'profile 缺少插件依赖')
  assert.equal(settings.profile.bundles.filter(name => name === plugin).length, 1)
  const installed = createRequire(manifest)
  for (const entry of [plugin, plugin + '/client']) {
    const file = installed.resolve(entry)
    assert.ok(statSync(file).size > 0, `入口文件为空 ${file}`)
    execFileSync(process.execPath, ['--check', file])
  }

  // 完整配置可能包含敏感信息，只在内存中检查插件行。
  const config = dsh(['--profile', 'web', '--dump-config'], true)
  assert.ok(/^\s*name: gitee-ent-workbench\s*$/m.test(config), 'Web 配置缺少工作台')
  console.log('DSH Web 插件注册、Host 和 Client 入口、配置合成检查通过')
} finally {
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
