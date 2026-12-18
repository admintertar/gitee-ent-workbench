import { execFileSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DSH_ROOT = resolve(REPOSITORY_ROOT, '../dsh')
const TYPESCRIPT = resolve(DSH_ROOT, 'node_modules/typescript/bin/tsc')

execFileSync(process.execPath, [TYPESCRIPT, '-p', 'host/tsconfig.json'], {
  cwd: REPOSITORY_ROOT,
  stdio: 'inherit',
})
execFileSync(process.execPath, [TYPESCRIPT, '-b', 'web/tsconfig.json'], {
  cwd: REPOSITORY_ROOT,
  stdio: 'inherit',
})
execFileSync(process.execPath, ['web/scripts/build.mjs'], {
  cwd: REPOSITORY_ROOT,
  stdio: 'inherit',
})
