import { execFileSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DSH_ROOT = resolve(REPOSITORY_ROOT, '../dsh')
const TYPESCRIPT = resolve(DSH_ROOT, 'node_modules/typescript/bin/tsc')

// Host 的运行入口由打包脚本生成，避免 tsc 用需要相邻模块的开发入口覆盖它。
execFileSync(process.execPath, [TYPESCRIPT, '-p', 'host/tsconfig.json', '--noEmit'], {
  cwd: REPOSITORY_ROOT,
  stdio: 'inherit',
})
execFileSync(process.execPath, [TYPESCRIPT, '-b', 'web/tsconfig.json'], {
  cwd: REPOSITORY_ROOT,
  stdio: 'inherit',
})
await import('./prepare.mjs')
