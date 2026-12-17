# Gitee Enterprise 工作台 Web Client

该目录包含组合包 gitee-ent-workbench 的 Web Client 源码。根目录 manifest 导出 ./client 浏览器入口，与 Host 共用一个 DSH 插件行。

Client 保留 DSH 原生左侧栏、设置面板、会话引擎和其他插件面板，通过品牌、面板导航、Workspace 浏览区和设置账号入口插槽接入 Gitee。未完成企业配置时，项目概览主面板呈现引导流程。项目成功加载后显示项目概览、代码仓库、知识库面板及工作项列表。

Gitee 菜单注册在 single slot `settings.launcher`，优先级为 `-100`。菜单项“设置”打开 Gitee 账号设置。DeepSeek Platform 账号与余额从 DSH 设置面板中的 DeepSeek 账号分区访问。

在 macOS Desktop 中，项目概览、代码仓库、知识库、需求、任务和缺陷六个主面板的顶部区域使用 DSH 的 `data-window-drag` 标记拖动窗口。页面顶部留白归标题行所有，并计入桌面窗口控件间距。知识库保留居中的内容卡片，由独立的顶部空白行提供拖动区域。

## 主要源码

- src/client/index.ts 注册 DSH slots、菜单、设置分区和工作台视图。
- src/client/workbenchStore.ts 管理 OAuth/MCP 引导、项目恢复、自动刷新和会话关联。
- src/client/SetupViews.tsx 与 src/client/GiteeAccountSettingsSection.tsx 实现配置引导和账号设置。
- src/client/GiteeSidebar.tsx 与 src/client/GiteeMainPanels.tsx 实现工作项浏览及主面板导航。
- scripts/build.mjs 编译 Client TypeScript 并构建 DSH lazy-CJS 与 CSS Modules bundle。

## 验证

在仓库根目录运行构建、类型检查和 Web 测试：

~~~sh
node scripts/build.mjs
node ../dsh/node_modules/typescript/bin/tsc -b web/tsconfig.json
node ../dsh/node_modules/vitest/vitest.mjs run --config web/vitest.config.ts
~~~

Client 构建文件位于 web/lib/client.js，组合包通过根 package.json 的 ./client export 暴露它。
