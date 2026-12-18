# Gitee Enterprise 工作台 Web Client

该目录包含组合包 gitee-ent-workbench 的 Web Client 源码。根目录 manifest 导出 ./client 浏览器入口，与 Host 共用一个 DSH 插件行。

Client 保留 DSH 原生左侧栏、设置面板、会话引擎和其他插件面板，通过品牌、面板导航、Workspace 浏览区和设置账号入口插槽接入 Gitee。未完成企业配置时，项目概览主面板呈现引导流程。项目成功加载后显示项目概览、代码仓库、知识库面板及工作项列表。

Gitee 菜单注册在 single slot `settings.launcher`，优先级为 `-100`。菜单项“设置”打开 Gitee 账号设置。DeepSeek Platform 账号与余额从 DSH 设置面板中的 DeepSeek 账号分区访问。

在 macOS Desktop 中，项目概览、代码仓库、知识库、需求、任务和缺陷六个主面板的顶部区域使用 DSH 的 `data-window-drag` 标记拖动窗口。页面顶部留白归标题行所有，并计入桌面窗口控件间距。知识库保留居中的内容卡片，由独立的顶部空白行提供拖动区域。

## 主要源码

- src/client/index.ts 注册 DSH slots、菜单、设置分区和工作台视图。
- src/client/workbenchStore.ts 组合各功能状态模块，提供共享快照与现有工作台动作入口。
- src/client/features/setup/ 拆分 OAuth、企业、项目、MCP Token、目录绑定和恢复视图。store.ts 管理启动恢复与凭据保存后的引导，projects.ts 管理项目加载、目录绑定与自动刷新。
- src/client/features/account/ 与 src/client/features/deepseek-account/ 实现 Gitee 和 DeepSeek 账号设置，account/store.ts 管理 OAuth 授权、Desktop 授权轮询与退出。
- src/client/features/overview/、src/client/features/repositories/ 和 src/client/features/knowledge/ 实现概览、代码仓库与知识库面板。
- src/client/features/sidebar/ 实现工作区侧栏和主面板导航。
- src/client/features/work-items/ 实现需求、任务和缺陷浏览，含会话生命周期、详情展示与缓存。
- src/client/component/ 存放多个功能共用的 Gitee 图标组件。
- scripts/build.mjs 编译 Client TypeScript 并构建 DSH lazy-CJS 与 CSS Modules bundle。

## 验证

在仓库根目录运行构建、类型检查和 Web 测试：

~~~sh
node scripts/build.mjs
node ../dsh/node_modules/typescript/bin/tsc -b web/tsconfig.json
node ../dsh/node_modules/vitest/vitest.mjs run --config web/vitest.config.ts
~~~

Client 构建文件位于 web/lib/client.js，组合包通过根 package.json 的 ./client export 暴露它。
