import { rm } from 'node:fs/promises'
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

// 打包会清空 types 并生成单文件 Host。同步移除目录外的 tsc 缓存，
// 让下次本地构建重新生成入口依赖的所有子模块和声明文件。
await rm(resolve(repositoryRoot, 'host/lib/tsconfig.tsbuildinfo'), { force: true })
await build({
  cwd: repositoryRoot,
  entry: { index: 'host/src/index.ts' },
  outDir: 'host/lib/types',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  tsconfig: false,
  // tsdown 将顶层 false 转为 undefined，需要同时关闭 Rolldown 对同级 DSH 开发配置的自动查找。
  inputOptions: { tsconfig: false },
  fixedExtension: false,
  dts: false,
  clean: true,
  sourcemap: true,
  deps: { neverBundle: specifier => specifier.startsWith('@deepseek-ai/') },
})

process.env.GITEE_ENT_WORKBENCH_RUNTIME_BUILD = '1'
await import('../web/scripts/build.mjs')
