# Gitee 工作台接入 DSH 原生左侧栏设计

## 目标

保留 DSH `ui-sidebar` 提供的侧栏外壳和插槽组合，让 Gitee 工作台使用原生品牌区、面板导航、内容区和底部操作区。侧栏折叠、导航按钮、设置入口及其他插件注册的面板继续由 DSH 渲染。

Gitee 侧栏内容按 DSH 插槽职责拆分。`sidebar.panellist` 注册“项目概览”“代码仓库”“知识库”三个入口，每个入口对应同 ID 的 `main` keyed slot。它们按 DSH 面板规则默认显示，仍可由已启用的面板自定义功能取消固定。`sidebar.workspaces` 由 Gitee 工作项浏览器占用，替换默认 Workspace/Session 浏览器。该替换是明确的产品决定，DSH 侧栏外壳、其他面板注册和底部设置保持在原生实现中。

## 插槽映射

| Gitee 能力 | DSH 插槽 | 实现方式 |
| --- | --- | --- |
| Gitee 图标 | `sidebar.brand.mark` | 使用现有 `GiteeIcon`，遵从 DSH 提供的尺寸 |
| 工作台名称及当前项目上下文 | `sidebar.brand.name` | 展示本地化工作台名 |
| 项目概览、代码仓库、知识库导航 | `sidebar.panellist` | 注册三个 root 面板项，并为每项注册对应 `main` keyed 内容 |
| 代码仓库数量 | `sidebar.panellist.trailing` | 在“代码仓库”面板行显示不可交互的数量 |
| 工作项筛选、搜索、分页列表 | `sidebar.workspaces` | 注册 Gitee 浏览器作为整个 Workspace/Session 浏览区的 occupant |
| Gitee 用户账号菜单 | `sidebar.footer.action` | 按原生 `wide` 状态显示账号菜单 |
| DSH 设置 | `sidebar.settings` | 不注册 Gitee occupant，保留原生设置入口 |

## 面板和路由

项目概览面板沿用现有 `gitee-workbench` ID。它在 OAuth、企业、令牌、项目选择及本地目录绑定阶段显示现有引导视图；进入项目后显示当前项目概览。代码仓库面板展示项目关联仓库。知识库面板保留为独立占位面板，待知识库页面能力进入后再接入实际内容。

工作台处于设置/恢复流程时，布局选中项目概览面板。项目工作台恢复成功后，布局仍按现有行为切到 DSH 原生会话视图。选择工作项时也切回会话并打开 Gitee 右栏。用户随时可从 `sidebar.panellist` 切换到三个 Gitee 主面板，其他插件的导航面板仍由 DSH `SidebarRoot` 收集和显示。

“关联仓库”不是单个面板入口，也不是每个仓库各注册一个导航项。入口“代码仓库”对应一个主面板，项目关联仓库列表在该主面板中展示；导航行尾可用 `sidebar.panellist.trailing` 显示仓库数量。

## Workspace 区域的边界

`sidebar.workspaces` 是 DSH 声明的 single slot，Gitee occupant 会取代 `ui-workspace` 的 Workspace/Session 浏览器，但不会替换 `SidebarRoot`。DSH 在 Workspace 浏览器内部声明或使用的目录流程、Session 菜单项、Session 行装饰与操作插槽不会因 Gitee occupant 自动渲染。Gitee 项目绑定仍通过 DSH Workspace API 创建或打开 Workspace，工作项会话也继续通过 DSH Workspace/Session API 启动。此侧栏区域不再显示 Workspace/Session 浏览器。

Gitee occupant 使用 DSH 传入的 `wide`、`expandSidebar` 和 `useSectionScroller` 能力，在原生栏宽下工作，并将工作项列表绑定为该侧栏 viewport 的滚动区域。折叠状态显示工作项搜索入口，激活后展开侧栏并聚焦搜索框。

## 非目标

- 不再注册高优先级 `sidebar` 覆盖组件。
- 不再用 Gitee 组件自绘原生品牌行、侧栏开关、折叠轨道或设置位置。
- 不更改 DSH `ui-sidebar` 契约或修改 DSH 源码。
- 本次只调整左侧栏集成，现有右栏实现不在本设计范围内。

## 验收标准

1. DSH 原生 `sidebar` occupant 生效，且 Gitee 不注册 `sidebar` 高优先级替代项。
2. DSH 品牌行显示 Gitee 图标和工作台名称，折叠状态由 DSH 自身处理。
3. DSH 原生导航中显示“项目概览”“代码仓库”“知识库”，点击后能切换到对应 Gitee `main` 面板。
4. 代码仓库面板展示当前项目关联仓库，导航项可以显示仓库数量。
5. Gitee 工作项筛选、搜索、加载和本地关联会话位于 `sidebar.workspaces` 区域。
6. DSH 设置入口和其他插件通过 `sidebar.panellist` 注册的面板继续可用。
7. 工作项选择仍能打开 DSH 会话视图及 Gitee 右栏。
