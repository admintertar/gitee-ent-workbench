import { execFileSync } from 'node:child_process'
import { readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const packageDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const dshRoot = resolve(packageDirectory, '../dsh')
const requireFromPackage = createRequire(resolve(packageDirectory, 'package.json'))
const requireFromDsh = createRequire(resolve(dshRoot, 'package.json'))
let tsdownPath
try { tsdownPath = requireFromPackage.resolve('tsdown') }
catch { tsdownPath = requireFromDsh.resolve('tsdown') }
let lightningcss
try { lightningcss = requireFromPackage('lightningcss') }
catch { lightningcss = requireFromDsh('lightningcss') }
const { build, Rolldown } = await import(pathToFileURL(tsdownPath).href)
const { transform } = lightningcss

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPOSITORY_ROOT = resolve(PACKAGE_DIR, '..')
const DSH_ROOT = resolve(REPOSITORY_ROOT, '../dsh')
const TSC_BIN = resolve(DSH_ROOT, 'node_modules/typescript/bin/tsc')

const PLATFORM_EXTERNALS = new Set([
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  'zod',
  '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-dockkit',
])
const PLATFORM_EXTERNAL_REQUIRE = /require\([`\"]([^`\"]+)[`\"]\)/g

function stripClientSuffix(specifier) {
  return specifier.endsWith('/client') ? specifier.slice(0, -'/client'.length) : specifier
}

function isPlatformExternal(specifier) {
  return PLATFORM_EXTERNALS.has(specifier) || PLATFORM_EXTERNALS.has(stripClientSuffix(specifier))
}

const CSS_VIRTUAL_PREFIX = '\0gitee-css:'
const CSS_VIRTUAL_SUFFIX = '.mjs'

async function main() {
  const manifest = JSON.parse(await readFile(resolve(REPOSITORY_ROOT, 'package.json'), 'utf8'))
  const packageId = manifest.name

  if (process.env.GITEE_ENT_WORKBENCH_RUNTIME_BUILD !== '1') {
    execFileSync(process.execPath, [TSC_BIN, '-b', resolve(PACKAGE_DIR, 'tsconfig.json')], {
      cwd: PACKAGE_DIR,
      stdio: 'inherit',
    })
  }

  const styles = new Map()
  const styleMarker = '/*__dshChunkStyles_gitee_workbench__*/'

  await build({
    cwd: PACKAGE_DIR,
    entry: { client: 'src/client/index.ts' },
    outDir: 'lib',
    format: ['cjs'],
    platform: 'browser',
    target: 'es2024',
    tsconfig: false,
    fixedExtension: false,
    dts: false,
    clean: false,
    sourcemap: true,
    minify: { compress: false, mangle: false },
    deps: {
      neverBundle: isPlatformExternal,
      alwaysBundle: specifier => !isPlatformExternal(specifier),
    },
    inputOptions: {
      // 安装时没有同级 DSH 源码，阻止 Rolldown 再次发现开发用的 tsconfig。
      tsconfig: false,
      resolve: {
        conditionNames: [
          (process.env.NODE_ENV ?? 'production') === 'development' ? 'development' : 'production',
          'browser',
          'import',
          'module',
          'default',
        ],
      },
    },
    define: {
      'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env.MODE': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env': JSON.stringify({ MODE: process.env.NODE_ENV ?? 'production' }),
    },
    plugins: [
      {
        name: 'gitee-markdown-browser-runtime',
        resolveId(source, importer) {
          const browserModules = {
            '#minpath': 'minpath.browser.js',
            '#minproc': 'minproc.browser.js',
            '#minurl': 'minurl.browser.js',
          }
          const browserModule = browserModules[source]
          if (browserModule === undefined || importer === undefined) return null
          return resolve(dirname(importer), browserModule)
        },
      },
      {
        name: 'gitee-css-modules',
        resolveId(source, importer) {
          if (!source.endsWith('.module.css')) return null
          const abs = importer ? resolve(dirname(importer), source) : resolve(PACKAGE_DIR, source)
          return `${CSS_VIRTUAL_PREFIX}${abs}${CSS_VIRTUAL_SUFFIX}`
        },
        async load(virtualId) {
          if (!virtualId.startsWith(CSS_VIRTUAL_PREFIX)) return null
          const fileId = virtualId.slice(CSS_VIRTUAL_PREFIX.length, -CSS_VIRTUAL_SUFFIX.length)
          // 使用仓库相对路径生成 CSS 类名，避免检出目录影响已提交的产物。
          const relPath = relative(PACKAGE_DIR, fileId).split(sep).join('/')
          const source = await readFile(fileId)
          const compiled = transform({
            filename: relPath,
            code: source,
            cssModules: { pattern: '[hash]_[local]' },
            minify: true,
          })
          const classMap = {}
          for (const [local, exp] of Object.entries(compiled.exports ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
            classMap[local] = exp.name
          }
          styles.set(virtualId, {
            path: relPath,
            cssText: compiled.code.toString(),
          })
          return {
            code: `export default ${JSON.stringify(classMap)};`,
            moduleSideEffects: 'no-treeshake',
          }
        },
      },
      {
        name: 'gitee-dsh-style-factory',
        renderChunk(code, chunk) {
          const marker = code.indexOf(styleMarker)
          if (marker < 0) {
            throw new Error(`build: missing style factory marker in ${chunk.fileName}`)
          }
          const resources = new Map()
          for (const moduleId of Object.keys(chunk.modules)) {
            const style = styles.get(moduleId)
            if (style !== undefined) resources.set(style.path, style)
          }
          const entries = [...resources.values()]
            .map(style => `${JSON.stringify(style.path)}: { text: () => ${JSON.stringify(style.cssText)} }`)
            .join(',')
          const output = new Rolldown.RolldownMagicString(code)
          output.overwrite(
            marker,
            marker + styleMarker.length,
            resources.size === 0 ? '' : `, meta: () => ({ stylesheets: {${entries}} })`,
          )
          return output
        },
      },
    ],
    outputOptions: {
      entryFileNames: 'client.js',
      banner: () => `window.__ModuleLoader__.load({ id: ${JSON.stringify(packageId)}, factory: (require) => {`,
      intro: 'var module = { exports: {} }; var exports = module.exports;',
      footer: `return module.exports; }${styleMarker} });`,
    },
  })

  const clientBundle = await readFile(resolve(PACKAGE_DIR, 'lib/client.js'), 'utf8')
  const unregisteredDependencies = [...clientBundle.matchAll(PLATFORM_EXTERNAL_REQUIRE)]
    .map(([, specifier]) => specifier)
    .filter(specifier => !isPlatformExternal(specifier))
  if (unregisteredDependencies.length > 0) {
    throw new Error(`build: client bundle contains non-platform requires without module-table factories: ${[...new Set(unregisteredDependencies)].join(', ')}`)
  }

  await rm(resolve(PACKAGE_DIR, 'lib/client.d.ts'), { force: true }).catch(() => {})
}

await main()
