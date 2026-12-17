# Gitee 工作台接入 DSH 原生左侧栏设计

## 目标

保留 DSH `ui-sidebar` 提供的侧栏外壳和插槽组合，让进入项目工作台后的 Gitee 界面使用原生品牌区、面板导航、内容区和底部操作区。侧栏折叠、导航按钮、设置入口及其他插件注册的面板继续由 DSH 渲染。OAuth、企业/项目选择、MCP 令牌和本地目录绑定属于进入工作台前的引导阶段，详见[前置引导页设计](pre-workbench-onboarding-design.md)。

项目工作台阶段的 Gitee 侧栏内容按 DSH 插槽职责拆分。进入项目工作台后，`sidebar.panellist` 显示“项目概览”“代码仓库”“知识库”三个入口，每个入口对应同 ID 的 `main` keyed slot。它们按 DSH 面板规则默认显示，仍可由已启用的面板自定义功能取消固定。前置阶段只显示固定的“项目概览”入口，且仍由该 `main` keyed slot 承载引导/恢复页面。`sidebar.workspaces` 由 Gitee 工作项浏览器占用，替换默认 Workspace/Session 浏览器，但仅在项目准备完成后显示。该替换是明确的产品决定，DSH 侧栏外壳、其他面板注册和 DSH 原生设置面板保持在原生实现中。DSH 账号菜单插件在工作台 Profile 中启用，DeepSeek Platform 登录、账号余额、用量、充值和账号专属模型均沿用 DSH 原生实现。`settings.launcher` 由 Gitee 菜单占据，提供 Gitee 设置和“Deepseek账号与余额”快捷入口；账号设置分区由 DSH 原生页面渲染，并可在未登录时发起登录。模型 API Key 设置继续保留。四步配置流程不会渲染在侧栏槽位中。

## 插槽映射

| Gitee 能力 | DSH 插槽 | 实现方式 |
| --- | --- | --- |
| Gitee 图标 | `sidebar.brand.mark` | 始终注册，使用现有 `GiteeIcon`，遵从 DSH 提供的尺寸 |
| 工作台名称及当前项目上下文 | `sidebar.brand.name` | 始终注册，展示本地化工作台名 |
| 项目概览导航 | `sidebar.panellist` | 前置阶段和项目工作台均显示，对应 `main` keyed 内容在前置阶段显示引导/恢复页面 |
| 代码仓库、知识库导航 | `sidebar.panellist` | 仅在进入项目工作台后注册，对应同 ID 的 `main` keyed 内容 |
| 代码仓库数量 | `sidebar.panellist.trailing` | 仅在工作台就绪时，在“代码仓库”面板行显示不可交互的数量 |
| 工作项筛选、搜索、分页列表 | `sidebar.workspaces` | 仅在工作台就绪时注册 Gitee 浏览器作为整个 Workspace/Session 浏览区的 occupant |
| Gitee 用户账号菜单 | `settings.launcher` | Gitee 菜单占据 DSH 设置页内置的账号 launcher 插槽，提供“设置”、Deepseek账号与余额快捷入口、Gitee 设置分区及项目切换 |
| Gitee 账号与 MCP 企业令牌 | `settings.section`、`settings.section.icon` | 使用 DSH 原生设置导航和 Factory 页面；Gitee 账号分区 id 与图标 id 均为 `gitee-account` |
| DSH 设置外壳 | `sidebar.settings` | 不注册 Gitee occupant，保留原生 `ui-settings-general` 外壳和其他设置分区 |

## 面板和路由

项目概览面板沿用现有 `gitee-workbench` ID。完成前置引导并进入项目后，它显示当前项目概览。代码仓库面板展示项目关联仓库。知识库面板保留为独立占位面板，待知识库页面能力进入后再接入实际内容。

恢复项目工作台时，状态保持在前置引导页面，直至成功读取项目。此阶段三个 Gitee 侧栏面板入口尚未注册，只有固定的项目概览入口承载设置页面。进入工作台时注册代码仓库和知识库面板及入口，布局默认选择 DSH Conversation。选择工作项时仍使用 DSH Conversation 并打开 Gitee 右栏。用户可从 `sidebar.panellist` 切换到三个 Gitee 主面板，其他插件的导航面板仍由 DSH `SidebarRoot` 收集和显示。

“关联仓库”不是单个面板入口，也不是每个仓库各注册一个导航项。入口“代码仓库”对应一个主面板，项目关联仓库列表在该主面板中展示；导航行尾可用 `sidebar.panellist.trailing` 显示仓库数量。

## Workspace 区域的边界

`sidebar.workspaces` 是 DSH 声明的 single slot，Gitee occupant 会取代 `ui-workspace` 的 Workspace/Session 浏览器，但不会替换 `SidebarRoot`。DSH 在 Workspace 浏览器内部声明或使用的目录流程、Session 菜单项、Session 行装饰与操作插槽不会因 Gitee occupant 自动渲染。Gitee 项目绑定仍通过 DSH Workspace API 创建或打开 Workspace，工作项会话也继续通过 DSH Workspace/Session API 启动。此侧栏区域不再显示 Workspace/Session 浏览器。

Gitee occupant 使用 DSH 传入的 `wide`、`expandSidebar` 和 `useSectionScroller` 能力，在原生栏宽下工作，并将工作项列表绑定为该侧栏 viewport 的滚动区域。折叠状态显示工作项搜索入口，激活后展开侧栏并聚焦搜索框。

## 非目标

- 不再注册高优先级 `sidebar` 覆盖组件。
- 不再用 Gitee 组件自绘原生品牌行、侧栏开关、折叠轨道或设置位置。
- 不更改 DSH `ui-sidebar` 契约或修改 DSH 源码。
- 不用独立 Gitee 弹窗复制原生 DSH 设置页面。
- `settings.launcher` 仍由 Gitee 菜单提供，DSH 原生账号分区、Platform 登录和账号专属模型保持启用。

## 验收标准

1. DSH 原生 `sidebar` occupant 生效，且 Gitee 不注册 `sidebar` 高优先级替代项。
2. DSH 品牌行显示 Gitee 图标和工作台名称，折叠状态由 DSH 自身处理。
3. 前置阶段显示项目概览并隐藏代码仓库和知识库入口。进入项目工作台后，DSH 原生导航显示三个面板入口，点击后能切换到对应 Gitee `main` 面板。
4. 代码仓库面板展示当前项目关联仓库，导航项可以显示仓库数量。
5. 前置引导阶段在左侧栏之外呈现四步进度和当前表单。项目工作台内的工作项筛选、搜索及分页列表位于 `sidebar.workspaces` 区域。
6. Gitee 菜单中的“设置”和右栏令牌入口均通过 DSH 原生设置壳打开同一个 `gitee-account` 分区；菜单中的“Deepseek账号与余额”直接打开 `account` 分区。
7. DSH 其他设置分区和其他插件通过 `sidebar.panellist` 注册的面板继续可用。
8. DSH DeepSeek Platform 登录、账号余额、用量和充值入口可用；未登录时可从“Deepseek账号与余额”设置分区发起登录，登录后可使用账号专属模型。API Key 模型设置继续可用。
9. 工作项选择仍能打开 DSH 会话视图及 Gitee 右栏。
