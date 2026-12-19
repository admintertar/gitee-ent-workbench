import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'

const source = process.argv[2]
const { RUNNER_TEMP, PLUGIN_REPO, PLUGIN_SHA } = process.env
const plugin = 'gitee-ent-workbench'
assert.ok(source === 'local' || source === 'github')
const tools = join(RUNNER_TEMP, 'tools', 'node_modules')
const cli = join(tools, '@deepseek-ai', 'dsh', 'lib', 'bin.js')
const home = mkdtempSync(join(RUNNER_TEMP, 'dsh-smoke-'))
const profile = join(home, 'profiles', 'web')

const env = {
  ...process.env,
  PATH: join(tools, '.bin') + delimiter + process.env.PATH,
  DSH_HOME: home,
  DSH_TELEMETRY_MODE: 'DISABLED',
}

// 安装待测提交，保留全新 profile 默认的脚本策略。
function githubSpec() {
  assert.match(PLUGIN_REPO, /^[\w.-]+\/[\w.-]+$/)
  assert.match(PLUGIN_SHA, /^[a-f0-9]{40}$/)
  return `github:${PLUGIN_REPO}#${PLUGIN_SHA}`
}

// DSH 可在个别插件加载失败时启动。请求工作台自己的接口，验证 Host 已实际激活。
async function verifyActivation() {
  const server = spawn(process.execPath, [cli, 'web', '--no-open', '--host', '127.0.0.1', '--port', '0'], {
    env, cwd: home, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const closed = once(server, 'close')
  const timeout = setTimeout(() => server.kill('SIGKILL'), 90_000)
  try {
    // 启动 URL 和会话只在内存中使用，避免出现在 Actions 日志中。
    const url = await new Promise((resolve, reject) => {
      for (const input of [server.stdout, server.stderr]) {
        createInterface({ input }).on('line', line => {
          const match = /dsh web: (http:\/\/127\.0\.0\.1:\d+\/\S*)/.exec(line)
          if (match) resolve(new URL(match[1]))
          else if (line.includes('gitee-ent-workbench') && line.includes('did not activate')) {
            reject(new Error('工作台加载失败 ' + line))
          }
        })
      }
      closed.then(() => reject(new Error('DSH Web 在就绪前退出或启动超时')), reject)
    })
    const login = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10000) })
    assert.equal(login.status, 303)
    const cookie = login.headers.get('set-cookie')?.split(';', 1)[0]
    assert.ok(cookie, 'DSH Web 未建立会话')
    const response = await fetch(new URL('/gitee-ent-workbench/api/status', url), {
      headers: { cookie }, redirect: 'error', signal: AbortSignal.timeout(10000),
    })
    assert.equal(response.status, 200, '工作台状态接口不可用')
    assert.equal(typeof (await response.json()).connected, 'boolean')
  } finally {
    server.kill()
    await closed
    clearTimeout(timeout)
  }
}

try {
  const spec = source === 'github' ? githubSpec() : process.cwd()
  execFileSync(process.execPath, [cli, 'plugin', '--profile', 'web', 'add', spec], { env, stdio: 'inherit' })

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

  await verifyActivation()
  console.log('DSH Web 插件注册、Host 和 Client 入口、工作台状态接口检查通过')
} finally {
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
