import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'

const roots = ['host/src', 'host/tests', 'web/src', 'web/tests']
const limit = 600

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' })
}

// 以 NUL 分隔 Git 路径，保留空格、中文和换行符。
function paths(...args) {
  return git(...args, '-z', '--', ...roots).split('\0').filter(Boolean)
}

/** 保留空行和注释，末行缺少换行符时也计入一行。 */
function lineCount(source) {
  return source.split('\n').length - Number(source.endsWith('\n') || source === '')
}

// 按工作树最终内容检查，覆盖基线之后的提交、暂存区、未暂存及新文件。
process.chdir(git('rev-parse', '--show-toplevel').trimEnd())
const ref = process.argv[2] ?? 'HEAD'
const base = git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim()
const changed = new Set([
  ...paths('diff', '--name-only', '--no-renames', '--diff-filter=AMT', base),
  ...paths('ls-files', '--others', '--exclude-standard'),
])
const existing = new Set(paths('ls-tree', '-r', '--name-only', base))
let checked = 0
let failures = 0
for (const file of changed) {
  if (!/\.(?:[cm]?[jt]sx?|css)$/i.test(file) || !lstatSync(file).isFile()) continue
  checked++
  const lines = lineCount(readFileSync(file, 'utf8'))
  const review = file.includes('/tests/') ? 500 : 400
  if (lines <= review) continue

  // 仅允许同一路径的存量超限文件维持或缩减规模。
  const before = existing.has(file) ? lineCount(git('show', base + ':' + file)) : 0
  const split = lines > limit && lines > before
  if (split) failures++
  console.log(split ? '拆分' : '复查', file, before, '→', lines, '行')
}
console.log('已检查', checked, '个变更文件，需拆分', failures, '个')
if (failures) process.exitCode = 1
