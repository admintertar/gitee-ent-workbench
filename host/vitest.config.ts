import { defineConfig } from '../../dsh/node_modules/vitest/dist/config.js'
import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DSH_ROOT = `${resolve(PACKAGE_ROOT, '../dsh')}${sep}`

export default defineConfig({
  resolve: {
    alias: {
      '@deepseek-ai/cordis': `${DSH_ROOT}vendor/cordis/src/index.ts`,
      '@deepseek-ai/schemastery': `${DSH_ROOT}vendor/schemastery/src/index.ts`,
      '@deepseek-ai/dsh-host-webserver': `${DSH_ROOT}packages/host/webserver/src/index.ts`,
      '@deepseek-ai/dsh-credentials': `${DSH_ROOT}packages/credentials/credentials/src/index.ts`,
      '@deepseek-ai/dsh-mcp-manager': `${DSH_ROOT}packages/mcp/mcp-manager/src/index.ts`,
      '@deepseek-ai/dsh-tools': `${DSH_ROOT}packages/core/tools/src/index.ts`,
      '@deepseek-ai/dsh-workspace': `${DSH_ROOT}packages/workspace/workspace/src/index.ts`,
      '@deepseek-ai/dsh-llm': `${DSH_ROOT}packages/llm/llm/lib/index.js`,
      '@deepseek-ai/dsh-session': `${DSH_ROOT}packages/core/session/lib/index.js`,
      '@deepseek-ai/dsh-typert-protocol': `${DSH_ROOT}packages/typert/protocol/src/index.ts`,
      '@deepseek-ai/dsh-brand': `${DSH_ROOT}packages/util/brand/src/index.ts`,
      '@deepseek-ai/dsh-launch-environment': `${DSH_ROOT}packages/util/launch-environment/src/index.ts`,
      '@deepseek-ai/dsh-util-values': `${DSH_ROOT}packages/util/values/src/index.ts`,
      zod: `${DSH_ROOT}node_modules/zod/index.js`,
    },
  },
  root: PACKAGE_ROOT,
  test: {
    include: ['host/tests/**/*.spec.ts'],
    environment: 'node',
    pool: 'forks',
  },
})
