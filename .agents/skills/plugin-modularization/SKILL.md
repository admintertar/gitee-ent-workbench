---
name: plugin-modularization
description: "在 gitee-ent-workbench 新增功能、修复缺陷、重构或评审 Web、Host 和测试时使用。确定模块归属，拆分混合职责，检查文件增长，验证 Web 与 Desktop 的行为。"
---

# Gitee 工作台模块化开发

先读根目录 [AGENTS.md](../../../AGENTS.md)，在任务对应的独立 worktree 中操作。以下路径和命令均以插件根目录为准。

## 先确定改动归属

从用户操作追踪到页面、状态、请求和 Host 处理函数。为每个待改文件写出一句职责描述，明确它接收什么、返回什么、由谁清理资源。若两部分能独立变化或测试，沿这条边界拆开。只在本次涉及的功能中调整结构。

| 位置 | 放置的代码 |
| --- | --- |
| `web/src/client/index.ts` | 注册 DSH 插槽、注入能力、订阅与卸载 |
| `web/src/client/workbenchStore.ts` | 组合各功能的状态和操作，保留稳定的对外接口 |
| `web/src/client/features/<功能>/` | 页面、子视图、同名 CSS Module、功能专用 hook、状态和纯函数 |
| `web/src/client/component/` | 跨功能复用的 UI。通过 props 和回调传入数据与动作，依赖方向从功能指向公共组件 |
| `web/src/client/api.ts`、`types.ts` | 与 Host 的请求适配、跨功能共享契约，领域专用类型跟随功能 |
| `host/src/index.ts`、`config.ts` | 组装 Cordis 服务与生命周期、定义插件配置 |
| `host/src/routes/`、`http/` | 路由按业务分发，HTTP 层集中处理请求解析、来源校验、Cookie 和响应格式 |
| `host/src/oauth/`、`gitee/` | 前者管理凭证、回调与会话，后者封装 Gitee 上游请求和数据类型 |

沿用已有功能目录。Gitee 账号归 `account`，平台账号与余额归 `deepseek-account`，引导归 `setup`，导航归 `sidebar`，项目面板归 `overview`、`repositories`、`knowledge`，需求、任务和缺陷共用 `work-items`。跨域协作通过明确的接口或入口注入，避免循环引用。Web 经 Host 接口访问本地能力，凭证和文件系统操作留在 Host。

## 按变化原因拆分

1. 先定位现有调用方和回归用例。保留插件根包的两个导出、插槽 ID、路由、数据格式和持久化键，按需求调整明确要变更的行为。
2. 先提取能独立验证的逻辑，再移动状态和视图。将一次异步请求的取消、过期结果判断、失败恢复与状态更新放在同一处。给关键接口、方法和流程写中文注释，解释调用方依赖的条件。
3. 用具体职责命名文件。一起变化的小型辅助函数可以就近保留。避免按行号切成 `part1`、`part2`，或将无关逻辑集中进 `utils.ts`。保留必要的空行和注释。
4. 新增用例放到 `web/tests/<功能>.spec.tsx` 或 `host/tests/<领域>.spec.ts`。多个用例文件需要同一套准备逻辑时，提取共享 fixture。修改旧用例时可把相关测试组一并迁出。

**示例**　新增工作项筛选条件时，把控件放在 `features/work-items/`，列表查询和翻页重置归 `browser.ts`。若查询条件已有独立的组合与校验规则，提取 `filters.ts` 并单测。详情面板继续由 `useWorkItemDetailPanel.ts` 管理。若需新增接口，沿 `api.ts` → `host/src/routes/` → `host/src/gitee/` 扩展，在路由测试中验证参数和错误响应。

## 检查变更

在提交前运行 [行数检查脚本](scripts/check-size.mjs)。默认对比工作树与 HEAD，包含暂存、未暂存与未忽略的新文件。评审已提交的分支时传入分支起点的提交号。

~~~sh
node .agents/skills/plugin-modularization/scripts/check-size.mjs
node .agents/skills/plugin-modularization/scripts/check-size.mjs "$(git merge-base main HEAD)"
~~~

脚本统计 Web 和 Host 的 `src/`、`tests/` 下的 TS、JS、JSX、TSX 和 CSS 物理行。按 AGENTS.md 的阈值处理结果。

- **复查**　检查变更文件是否混入另一项职责。保留大文件时，在评审中说明继续放在一起的原因。
- **拆分**　脚本返回非零状态。将新增职责迁到所属功能，重新检查。存量超限文件按基线中的同一路径比较，迁移超限文件时同步拆分。

交付时按顺序执行仓库检查。Web 测试会读取构建后的入口。

~~~sh
node scripts/build.mjs
pnpm run typecheck
pnpm run test
npm pack --dry-run
git diff --check
git diff --cached --check
~~~

安装和打包直接读取仓库内的运行入口。修改源码后用 `node scripts/build.mjs` 重建并一起提交 `host/lib/types/index.js`、`web/lib/client.js` 和对应的两个 source map。用 `node -e "import('./host/lib/types/index.js')"` 检查入口。

涉及运行时改动时，在隔离的 Web 和 Desktop 环境确认插件实际指向当前 worktree，从真实入口走通受影响流程。改动引导时验证前后切换保留输入，改动工作项时验证快速切换后的数据归属，改动插槽时验证重复挂载与释放。交付时说明验证范围、发现的问题和处理结果。
