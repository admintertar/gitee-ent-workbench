# Gitee Enterprise 工作台 Web 插件 (`gitee-ent-workbench-web`)

DSH 浏览器侧 Web 插件包：保留 DSH 原生左侧栏、设置面板、会话引擎及其他插件面板，通过品牌、全局面板导航、Workspace 浏览区和设置账号入口插槽接入 Gitee 内容。Gitee 页面注册到 DSH 原生设置分区，提供账号资料和企业 MCP 令牌管理，同时接管右侧栏和引导主面板，实现 OAuth 授权、企业/项目选择、本地根目录绑定、最近项目自动恢复和三栏联动工作台。设置和恢复阶段在项目概览主面板中呈现四步引导。项目成功加载后注册“项目概览”“代码仓库”“知识库”三个 DSH 主面板，并用工作项筛选和列表替换原生 Workspace/Session 浏览区。

## 目录结构

- `src/index.ts`：最小 Host 入口，供 DSH Loader 挂载插件并由 `client-modules` 分发 `./client`。
- `src/client/index.ts`：始终注册项目概览 `main` keyed slot、概览导航、品牌、Workspace 浏览区、DSH 原生设置账号 launcher 和 Gitee 设置分区。项目进入工作台后，再通过 `ctx.slots.inject` 动态注册代码仓库和知识库 keyed 面板、导航入口及仓库计数。仅以 `priority: -100` 覆盖 `rightbar`。
- `src/client/workbenchStore.ts`：跨三栏共享的响应式工作台 Store，管理 OAuth/MCP 引导、最近项目恢复、5 分钟自动刷新与 `AppFrame` 布局切换。
- `src/client/GiteeSidebar.tsx`：`sidebar.workspaces` occupant（仅在项目工作台就绪后显示项目状态、工作项分类、搜索、分页和加载状态）。
- `src/client/GiteeSidebarSlots.tsx`：DSH 原生品牌 mark/name occupants。
- `src/client/GiteeMainPanels.tsx`、`src/client/GiteeRepositoriesPage.tsx`、`src/client/GiteeKnowledgePage.tsx`：三个 Gitee 导航面板图标、仓库详情和知识库占位页。
- `src/client/GiteeAccountLauncher.tsx`：`settings.launcher` 中的 Gitee 账号菜单及原生设置分区入口（Gitee 设置、切换项目、切换企业、退出登录）。
- `src/client/GiteeAccountSettingsSection.tsx`：注册到 DSH 原生 `settings.section` 的 Gitee 账号和 MCP 企业令牌页面。
- `src/client/WorkbenchPage.tsx` 与 `src/client/SetupViews.tsx`：项目概览 keyed panel 与前置配置页面（OAuth、四步进度、企业列表、MCP 令牌、项目列表、目录绑定（统一调用 DSH `directory.browser` Factory 或手动输入）与恢复错误重试）。
- `src/client/GiteeRightbar.tsx`：以 `priority: -100` 替换右侧栏 occupant（展示当前工作项详情、一键带入中栏原生 DSH 会话，以及测试结果与缺陷追踪首版占位）。
- `src/client/api.ts`、`src/client/normalize.ts`、`src/client/storage.ts`：同源 Host API 客户端、Gitee 负载规范化/引用提示词构造、非敏感本地状态持久化（不存储任何令牌或密钥）。
- `scripts/build.mjs`：TypeScript 编译与 DSH `window.__ModuleLoader__.load(...)` lazy-CJS + `lightningcss` CSS Modules 打包脚本。

本项目的 DSH profile overlay 保留原生设置面板和模型 API Key 配置，禁用 DSH DeepSeek 账号登录及其账号专属模型，让 Gitee 菜单占据原生账号入口。

## 构建与测试

仓库使用旁边的 DSH 源码 checkout 提供编译器、Vitest 和平台依赖。目录结构如下：

```text
workspace/
├── dsh/
└── gitee-ent-workbench/
```

在插件仓库根目录使用 Node.js 24 运行：

```bash
node web/scripts/build.mjs
node ../dsh/node_modules/vitest/vitest.mjs run --config web/vitest.config.ts
```

构建产物输出至 `lib/index.js`、`lib/client.js` 与 `lib/client.js.map`。
