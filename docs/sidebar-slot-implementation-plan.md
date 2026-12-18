# DSH 原生左侧栏插槽改造实施计划

**Goal:** 将 Gitee 工作台接入 DSH 原生左侧栏插槽，保留原生侧栏和其他插件面板，并将三个 Gitee 主面板加入 DSH 导航。

**Architecture:** 移除 Gitee 对 `sidebar` 与 `shell.leading` 的遮蔽注册。通过 DSH 已声明的品牌、导航、Workspace 浏览区及设置账号入口和页面插槽组合 Gitee UI。Gitee 账号菜单替代原生账号菜单，Gitee 账号和 MCP 企业令牌页面使用 DSH 原生设置面板。将现有引导/工作台主页面扩展成项目概览、代码仓库和知识库三个 `main` keyed slot。

**Tech Stack:** React 19、TypeScript、DSH `ui-slots`、DSH `ui-sidebar`、Vitest、Testing Library。

---

本计划依据 [侧栏插槽设计](sidebar-slot-design.md)。DSH 仓库当前有未跟踪的 directory-picker-browse 编译产物。本次不改动 DSH 仓库，所有实现和测试文件均在 `gitee-ent-workbench/` 仓库内。

产品阶段边界由[前置引导页设计](pre-workbench-onboarding-design.md)定义。项目概览面板继续提供 setup/recovery 页面，其他 Gitee 主面板和侧栏内容在项目工作台就绪后注册。

## Task 1: 扩展 Gitee 主面板模型和文案

**Files:**

- Modify: `web/src/client/workbenchStore.ts`
- Modify: `web/src/client/locales.ts`
- Test: `web/tests/workbench.spec.tsx`

1. 定义项目概览、代码仓库和知识库三个稳定 `MainPanelId` 常量，保留 `PANEL_ID` 兼容现有调用并让其代表项目概览。
2. 为新增面板入口及主面板标题、知识库占位说明补充中英文文案。
3. 调整 setup 与 workbench 路由，setup/recovery 选择项目概览；进入工作台时保持 DSH 会话视图；工作项会话跳转行为维持现状。仅项目概览入口在 setup/recovery 阶段显示，代码仓库和知识库入口随项目数据就绪后注册。
4. 添加路由断言，覆盖进入 setup 选择 overview 及进入工作台切换至会话面板。

## Task 2: 让 Gitee 内容填充 DSH 侧栏插槽

**Files:**

- Create: `web/src/client/GiteeSidebarSlots.tsx`
- Modify: `web/src/client/GiteeSidebar.tsx`
- Modify: `web/src/client/GiteeAccountLauncher.tsx`
- Modify: `web/src/client/index.ts`
- Modify: `web/tests/workbench.spec.tsx`

1. 创建 `sidebar.brand.mark` occupant，使用 `GiteeIcon` 并遵循插槽传入尺寸。
2. 创建 `sidebar.brand.name` occupant，显示工作台名称及非交互式当前项目上下文。
3. 将 Gitee 账号菜单迁入 DSH 原生设置 `settings.launcher`，沿用原生 `wide`、`settingsOpen`、快捷键和 `openSettings` 属性。
4. 将现有工作项区域改造为 `sidebar.workspaces` occupant，移除自绘 `<aside>`、品牌栏、折叠窄轨和账号底栏，保留 stepper、筛选、搜索、工作项列表及关联会话。
5. 使用 DSH `sidebar.workspaces` 的 `useSectionScroller` 将工作项列表绑定到原生侧栏滚动交接机制。
6. 在 `index.ts` 注册品牌和 footer slots，并移除 `sidebar` 与 `shell.leading` 的高优先级覆盖。保留当前 `rightbar` 实现。
7. 增加注册测试，确保 Gitee 注册品牌和工作区 occupant，不注册 `sidebar` 覆盖，也不注册 footer account action。

## Task 2b: 复用 DSH 原生设置与账号入口

1. 使用 `settings.launcher` 渲染现有 Gitee 账号菜单，并从 DSH 传入的 `openSettings('gitee-account')` 导航至 Gitee 设置页。
2. 使用 `settings.section` 和同 ID 的 `settings.section.icon` 注册 Gitee 账号与 MCP 企业令牌页。
3. 保持 DSH 原生账号插件、账号通知与账号专属模型启用；账号菜单由 Gitee launcher 占据时，DeepSeek账号与余额分区仍可直接打开并发起 Platform 登录。
4. 将右侧栏 MCP 配置入口接入同一 Gitee 设置分区；移除自建设置模态框与令牌覆盖层。
5. 验证在不同插件加载顺序下 Gitee 设置入口等待 DSH 原生插槽声明后注册，并确认其他设置分区仍由 DSH 原生工厂页面渲染。

## Task 3: 注册三个导航项和主面板内容

**Files:**

- Create: `web/src/client/GiteeRepositoriesPage.tsx`
- Create: `web/src/client/GiteeKnowledgePage.tsx`
- Modify: `web/src/client/WorkbenchPage.tsx`
- Modify: `web/src/client/index.ts`
- Modify: `web/tests/workbench.spec.tsx`

1. 在 setup/recovery 阶段，仅注册项目概览的 `sidebar.panellist` 入口。
2. 在项目数据加载成功后，动态注册代码仓库和知识库主面板及其 `sidebar.panellist` 入口，并以 `sidebar.panellist.trailing` 展示代码仓库数量。
3. 将现有 `WorkbenchPage` 作为项目概览面板，setup 时显示带四步进度的引导视图，工作台时显示项目基本信息和汇总信息。
4. 增加代码仓库主面板并展示当前项目关联仓库、路径和可用链接。
5. 增加知识库主面板占位内容。
6. 测试 setup/recovery 时只显示项目概览、进入工作台后三个 `main` ID 与导航注册 ID 一致、退出账号后清除项目面板导航，并确保账号菜单能从 DSH 原生账号设置入口正常打开。

## Task 4: 更新文档并完成验证

**Files:**

- Modify: `README.md`
- Review: `docs/sidebar-slot-design.md`
- Review: `docs/sidebar-slot-implementation-plan.md`

1. 更新项目 README 对左侧栏结构、面板和工作项浏览区的描述。
2. 运行 `npm test --prefix web`。
3. 运行 `npm run typecheck --prefix web`。
4. 运行 `npm run build --prefix web`。
5. 检查 Gitee 仓库 `git status --short`，确认 DSH checkout 中已有的未跟踪构建产物未被纳入或修改。
6. 在真实 DSH 页面检查原生侧栏品牌、折叠、面板切换、工作项滚动、账号入口和设置入口。
