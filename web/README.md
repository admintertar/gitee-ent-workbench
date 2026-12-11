# Gitee Enterprise 工作台 Web 插件 (`gitee-ent-workbench-web`)

DSH 浏览器侧全量替换 Web 插件包：在保留 DSH 核心布局、本地工作区与中栏原生会话引擎的前提下，全面接管侧边栏、右侧栏、顶部 chrome、引导主面板与弹窗，实现进入 DSH Web 根地址即直达 Gitee 企业项目工作台，以及 OAuth 授权、MCP 令牌配置、企业/项目选择、本地根目录绑定、最近项目自动恢复和三栏联动工作台。

## 目录结构

- `src/index.ts`：最小 Host 入口，供 DSH Loader 挂载插件并由 `client-modules` 分发 `./client`。
- `src/client/index.ts`：向 `main`、`sidebar`（`priority: -100`）、`rightbar`（`priority: -100`）、`shell.leading`（`priority: -100`）与 `shell.overlay`（MCP 令牌弹窗 + DSH 设置弹窗）注册组件及中英文词典。
- `src/client/workbenchStore.ts`：跨三栏共享的响应式工作台 Store，管理 OAuth/MCP 引导、最近项目恢复、5 分钟自动刷新与 `AppFrame` 布局切换。
- `src/client/GiteeSidebar.tsx`：全量替换左侧栏（引导阶段显示四步向导进度，进入项目后显示常用入口、关联仓库、工作项分类/搜索/分页及项目关联会话，并在底部固定 `GiteeAccountLauncher`）。
- `src/client/GiteeAccountLauncher.tsx`：左侧最下方账号触发条与上弹菜单（展示 Gitee 用户头像与名称，点击展开「设置」「切换项目」「切换企业」「退出登录」）。
- `src/client/GiteeSettingsModal.tsx`：复用 DSH 原生 `settings.section` 与 `settings.section.view` Factory 的双栏设置弹窗。
- `src/client/WorkbenchPage.tsx` 与 `src/client/SetupViews.tsx`：引导与恢复阶段的中栏主页面（OAuth、企业列表、MCP 令牌、项目列表、目录绑定（统一调用 DSH `directory.browser` Factory 或手动输入）与恢复错误重试）。
- `src/client/GiteeRightbar.tsx`：全量替换右侧栏（展示当前工作项详情、一键带入中栏原生 DSH 会话，以及测试结果与缺陷追踪首版占位）。
- `src/client/TokenModalOverlay.tsx`：挂载至 `shell.overlay` 的全局 MCP 企业令牌配置弹窗。
- `src/client/api.ts`、`src/client/normalize.ts`、`src/client/storage.ts`：同源 Host API 客户端、Gitee 负载规范化/引用提示词构造、非敏感本地状态持久化（不存储任何令牌或密钥）。
- `scripts/build.mjs`：TypeScript 编译与 DSH `window.__ModuleLoader__.load(...)` lazy-CJS + `lightningcss` CSS Modules 打包脚本。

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
