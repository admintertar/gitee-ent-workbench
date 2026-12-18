import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const requireFromPackage = createRequire(resolve(repositoryRoot, 'package.json'))
let tsdownPath
try {
  tsdownPath = requireFromPackage.resolve('tsdown')
} catch {
  const requireFromDsh = createRequire(resolve(repositoryRoot, '../dsh/package.json'))
  tsdownPath = requireFromDsh.resolve('tsdown')
}
const { build } = await import(pathToFileURL(tsdownPath).href)

await build({
  cwd: repositoryRoot,
  entry: { index: 'host/src/index.ts' },
  outDir: 'host/lib/types',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  tsconfig: false,
  fixedExtension: false,
  dts: false,
  clean: true,
  sourcemap: true,
  deps: { neverBundle: specifier => specifier.startsWith('@deepseek-ai/') },
})

process.env.GITEE_ENT_WORKBENCH_RUNTIME_BUILD = '1'
await import('../web/scripts/build.mjs')
