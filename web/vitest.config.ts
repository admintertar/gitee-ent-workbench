import { defineConfig } from '../../dsh/node_modules/vitest/dist/config.js'
import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DSH_ROOT = `${resolve(PACKAGE_ROOT, '../dsh')}${sep}`
const IM_NODE_MODULES = `${DSH_ROOT}packages/experimental/client-ui-im-connector/node_modules/`
const PRIMITIVES_NODE_MODULES = `${DSH_ROOT}packages/client/ui-primitives/node_modules/`

export default defineConfig({
  resolve: {
    alias: {
      react: `${PRIMITIVES_NODE_MODULES}react`,
      'react-dom': `${PRIMITIVES_NODE_MODULES}react-dom`,
      '@testing-library/react': `${DSH_ROOT}node_modules/@testing-library/react`,
      '@deepseek-ai/dsh-client-test-runtime': `${DSH_ROOT}packages/test-support/client-runtime/lib/index.js`,
      '@deepseek-ai/cordis': `${DSH_ROOT}vendor/cordis/src/index.ts`,
      '@deepseek-ai/dsh-client-store': `${DSH_ROOT}packages/client/store/src/index.ts`,
      '@deepseek-ai/dsh-client-ui-slots/client': `${DSH_ROOT}packages/client/ui-slots/src/client/index.ts`,
      '@deepseek-ai/dsh-client-ui-primitives/client': `${DSH_ROOT}packages/client/ui-primitives/src/client/index.ts`,
      '@deepseek-ai/dsh-client-ui-layout/client': `${DSH_ROOT}packages/client/ui-layout/src/client/index.ts`,
      '@deepseek-ai/dsh-client-ui-sidebar/client': `${DSH_ROOT}packages/client/ui-sidebar/src/client/index.ts`,
      '@deepseek-ai/dsh-client-ui-workspace/client': `${DSH_ROOT}packages/client/ui-workspace/src/client/index.ts`,
      '@deepseek-ai/dsh-client-ui-session/client': `${DSH_ROOT}packages/client/ui-session/src/client/index.ts`,
      '@deepseek-ai/dsh-client-ui-directory-picker-browse/client': `${DSH_ROOT}packages/client/ui-directory-picker-browse/src/client/index.ts`,
      '@deepseek-ai/dsh-client-locale/client': `${DSH_ROOT}packages/client/locale/src/client/index.ts`,
      '@deepseek-ai/dsh-client-ui-renderer/client': `${DSH_ROOT}packages/client/ui-renderer/src/client/index.ts`,
      '@deepseek-ai/dsh-api-workspace-controller/default-workspace': `${DSH_ROOT}packages/api/workspace-controller/src/default-workspace.ts`,
      '@deepseek-ai/dsh-util-values': `${DSH_ROOT}packages/util/values/src/index.ts`,
      '@deepseek-ai/dsh-brand': `${DSH_ROOT}packages/util/brand/src/index.ts`,
      clsx: `${IM_NODE_MODULES}clsx`,
    },
  },
  root: PACKAGE_ROOT,
  test: {
    include: ['web/tests/**/*.spec.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['web/tests/browser-setup.ts'],
    pool: 'forks',
  },
})
