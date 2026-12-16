# Web 使用 Gitee 企业 MCP 数据 API

本文面向 `web/`：页面通过 `web/src/client/api.ts` 调用同源 Host API；Host 读取本机保存的 Gitee 企业 MCP Token，代理请求 `https://api.gitee.com/enterprises`，并将 Gitee 响应返回给 Web。

```text
Web API client → /gitee-ent-workbench/api/* → Host → Gitee Enterprise API
```

Web 不应直接请求 Gitee Enterprise API，也不应读取、保存或发送 MCP Token。所有接口还要求有效的工作台 OAuth 会话和 DSH owner Peer；未配置 MCP Token 时返回 `409 mcp-token-required`。

## API Client

页面通过 `createWorkbenchApi()` 获取客户端：

```ts
import { createWorkbenchApi } from './api.ts'

const api = createWorkbenchApi()
```

客户端方法和对应 Host 路由如下：

| Web 方法 | Host 路由 | Gitee Enterprise API |
|---|---|---|
| `listEnterpriseIssues(enterpriseId, options)` | `GET /enterprises/issues?enterprise_id=...` | `GET /{enterprise_id}/issues` |
| `listIssueTypes(enterpriseId, options)` | `GET /issue-types?enterprise_id=...` | `GET /{enterprise_id}/issue_types/enterprise_issue_types` |
| `listIssueTypeStates(enterpriseId, issueTypeId, options)` | `GET /enterprises/{enterpriseId}/issue-states?issue_type_id=...` | `GET /{enterprise_id}/issue_types/{issue_type_id}/issue_states` |
| `getUserInfo()` | `GET /user` | `GET /users` (相对于 MCP 企业 API 基址 `https://api.gitee.com/enterprises`，完整路径为 `/enterprises/users`) |
| `listEnterpriseMembers(enterpriseId, options)` | `GET /enterprises/{enterpriseId}/members` | `GET /{enterprise_id}/members` |
| `getWorkItemDetail(enterpriseId, workItemId)` | `GET /enterprises/{enterpriseId}/issues/{workItemId}/detail` | 工作项核心详情和子项读取接口 |
| `getWorkItemDetailSection(enterpriseId, workItemId, section)` | `GET /enterprises/{enterpriseId}/issues/{workItemId}/detail/{section}` | 按需读取关联工作项、关联 PR、附件、评论或操作日志 |

返回对象会保留 Gitee 原始数据结构并加 `cached: false`：`{ issues }`、`{ types }`、`{ states }`、`{ user }` 或 `{ members }`。列表通常是 `{ total_count, data }` 分页对象。类型记录带 `category`；单条工作项内的 `issue_type` 模型带 `id`、`title`。

## 调用示例

### 列出项目工作项

```ts
const result = await api.listEnterpriseIssues(11, {
  program_id: '22',
  state: 'open',
  issue_type_id: '114',
  issue_state_ids: '900',
  assignee_id: '7',
  page: 1,
  per_page: 20,
})
const page = result.issues as { total_count: number; data: Array<Record<string, unknown>> }
```

`EnterpriseIssueQuery` 支持 `project_id`、`program_id`、`state`、`only_related_me`、`assignee_id`、`author_id`、`collaborator_ids`、`created_at`、`finished_at`、`plan_started_at`、`deadline`、`search`、`filter_child`、`issue_state_ids`、`issue_type_id`、`label_ids`、`priority`、`scrum_sprint_ids`、`scrum_version_ids`、`kanban_ids`、`kanban_column_ids`、`sort`、`direction`、`page`、`per_page`。多值筛选按逗号分隔。Host 只转发白名单内参数，并固定附加 `show_scrum_sprints=true`。

### 获取类型与状态

```ts
const typesResult = await api.listIssueTypes(11, { program_id: 22, page: 1, per_page: 100 })
const types = typesResult.types as { data: Array<{ id: number; title: string; category: string }> }

const statesResult = await api.listIssueTypeStates(11, types.data[0]!.id, { page: 1, per_page: 100 })
const states = statesResult.states as { data: Array<{ id: number; title: string }> }
```

`listIssueTypes` 的选项为 `search`、`sort`、`direction`、`program_id`、`scope`、`category`、`page`、`per_page`。`category` 可为 `task`、`bug`、`requirement`、`feature`。`listIssueTypeStates` 支持 `sort`（`created_at` / `updated_at`）、`direction`、`page`、`per_page`。

### 获取工作项详情

```ts
const detail = await api.getWorkItemDetail(11, 44)
const notes = await api.getWorkItemDetailSection(11, 44, 'notes')
```

`/detail` 通过 MCP Token 并行读取核心详情和子工作项，子工作项使用企业工作项列表的 `parent_id` 查询参数读取。响应包含 `detail`、`children`、`childrenCount` 和 `cached: false`。核心详情或子工作项读取失败时 Host 返回错误。

按需区块接口的 `section` 可为 `related`、`reviews`、`attachments`、`notes` 或 `logs`。响应为 `{ section, data, cached: false }`，其中 `data` 保留对应 Gitee API 的原始响应。它们分别映射到工作项关联、关联代码评审、附件、评论和操作日志接口。无效的 `section` 返回 404。Gitee 当前 SDK 未定义工作项关联测试用例查询接口，界面会明确展示该接口不可用。

### 用户与企业成员

```ts
const currentUser = await api.getUserInfo()
const membersResult = await api.listEnterpriseMembers(11, {
  search: 'alice',
  ident: 'member',
  page: 1,
  per_page: 50,
})
```

`getUserInfo()` 返回当前授权 MCP 用户，不支持按任意用户 ID 查询。成员列表选项为 `ident`、`is_block`、`group_id`、`role_id`、`search`、`sort`、`direction`、`include_member_histories`、`page`、`per_page`。成员响应可能含邮箱和电话等个人数据，UI 只应在确有需要时展示。

## 错误处理

Host 错误统一为 `{ error: { code, message } }`；`createWorkbenchApi()` 对非 2xx 响应抛出 `WorkbenchApiError`，可通过 `toWorkbenchFailure(error)` 转成 UI 友好的失败类别。常见错误包括：`gitee-unauthorized`（需重新授权）、`mcp-token-required`（需配置令牌）、`mcp-token-invalid`（令牌失效）、`gitee-forbidden`（权限不足）、`gitee-not-found` 和 `gitee-rate-limited`。Host 不返回令牌或 Gitee 原始错误详情。

## 现有项目列表接口

`loadProject()` 会返回项目详情、关联仓库和 overview。首次打开项目时，Web 与全部第一页并行加载。`loadProjectOverview()` 用于单独刷新 overview。`listIssues(enterpriseId, programId, options)` 继续提供列表、搜索和分页，分类筛选由 Host 映射到 Gitee `issue_type_category` 参数。Web 按企业、项目、分类、搜索词和页码缓存已加载页，并用无关键字的列表 `total_count` 与 overview 数量检查数据变化。新增 `listEnterpriseIssues` 提供 MCP 工具所覆盖的完整筛选参数。
