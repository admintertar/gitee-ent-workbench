# Gitee 企业 MCP 工作项工具

本文整理 Gitee 企业 MCP Server（`@gitee/mcp-gitee-ent`）中与企业工作项查询相关的两个工具：`list_enterprise_issues` 和 `list_issue_types`。参数及返回字段依据 MCP Server 源码定义；实际可查询范围仍受企业权限和 Gitee 服务端行为限制。

## `list_enterprise_issues`

列出企业工作项。底层请求为 `GET /{enterprise_id}/issues`，返回分页对象 `{ "total_count": number, "data": [...] }`。

| 参数 | 类型 | 必填 | 说明 |
|---|---|---:|---|
| `enterprise_id` | number | 是 | 企业 ID。 |
| `project_id` | string | 否 | 关联仓库 ID。 |
| `program_id` | string | 否 | 关联项目 ID；支持逗号分隔多个 ID。 |
| `state` | string | 否 | 工作项状态；定义值：`open`、`closed`、`rejected`、`progressing`。 |
| `only_related_me` | string | 否 | 是否仅查询与当前授权用户相关的工作项：`0` 否，`1` 是。 |
| `assignee_id` | string | 否 | 指派人 ID。 |
| `author_id` | string | 否 | 创建人 ID。 |
| `collaborator_ids` | string | 否 | 协作者 ID，逗号分隔。 |
| `created_at` | string | 否 | 创建时间筛选，格式见下文。 |
| `finished_at` | string | 否 | 完成时间筛选，格式同 `created_at`。 |
| `plan_started_at` | string | 否 | 计划开始日期，格式 `yyyy-mm-dd`。 |
| `deadline` | string | 否 | 截止日期，格式 `yyyy-mm-dd`。 |
| `search` | string | 否 | 搜索词。 |
| `filter_child` | string | 否 | 是否过滤子工作项：`0` 否，`1` 是。 |
| `issue_state_ids` | string | 否 | 工作项状态 ID，多个值逗号分隔。 |
| `issue_type_id` | string | 否 | 工作项类型 ID；不是固定枚举值，应从类型列表中获取。 |
| `label_ids` | string | 否 | 标签 ID，多个值逗号分隔。 |
| `priority` | string | 否 | 优先级，多个值逗号分隔。 |
| `scrum_sprint_ids` | string | 否 | Scrum 迭代 ID，多个值逗号分隔。 |
| `scrum_version_ids` | string | 否 | Scrum 版本 ID，多个值逗号分隔。 |
| `kanban_ids` | string | 否 | 看板 ID，多个值逗号分隔。 |
| `kanban_column_ids` | string | 否 | 看板列 ID，多个值逗号分隔。 |
| `sort` | string | 否 | 排序字段：`created_at`、`updated_at`、`deadline`、`priority`。 |
| `direction` | string | 否 | 排序方向：`asc` 升序、`desc` 降序。 |
| `page` | number | 否 | 页码，默认 `1`。 |
| `per_page` | number | 否 | 每页数量，默认 `20`。 |

`created_at` / `finished_at` 时间筛选支持区间、指定时间及比较形式，时间部分采用 `yyyymmddTHH:MM:SS+08:00`：

- 区间：`20261201T00:00:00+08:00-20261214T23:59:59+08:00`
- 指定时间：`20261214T12:00:00+08:00`
- 早于：`<20261214T12:00:00+08:00`
- 晚于：`>20261214T12:00:00+08:00`

工作项数据模型包含 `id`、`ident`、`title`、`program_id`、`project_id`、`state`、`priority_human`、时间字段、`labels`、`assignee`、`author`、`collaborators`、`scrum_sprint`、工时字段等。每项的 `issue_type` 是对象，模型定义字段为 `id` 和 `title`；该工作项响应模型不包含类型 `category`。

## `list_issue_types`

列出企业工作项类型。底层请求为 `GET /{enterprise_id}/issue_types/enterprise_issue_types`，返回分页对象 `{ "total_count": number, "data": [...] }`。

| 参数 | 类型 | 必填 | 说明 |
|---|---|---:|---|
| `enterprise_id` | number | 是 | 企业 ID。 |
| `search` | string | 否 | 搜索字段。 |
| `sort` | string | 否 | 排序字段：`created_at`、`updated_at`、`serial`。 |
| `direction` | string | 否 | 排序方向：`asc`、`desc`。 |
| `program_id` | number | 否 | 限定项目 ID。 |
| `scope` | string | 否 | 查询范围：`all`、`customize`。 |
| `category` | string | 否 | 工作项类型分类：`task`、`bug`、`requirement`、`feature`。注意参数名是 `category`，不是 `issue_type_category`。 |
| `page` | number | 否 | 页码，默认 `1`。 |
| `per_page` | number | 否 | 每页数量，默认 `20`。 |

每个类型记录的模型字段为 `id`、`ident`、`title`、`description`、`template`、`category`、`created_at`、`updated_at`。获取项目可用类型时，传 `enterprise_id` 和 `program_id`；需要分类筛选时再传 `category`。

## `list_issue_type_states`

列出某个工作项类型下的状态。底层请求为 `GET /{enterprise_id}/issue_types/{issue_type_id}/issue_states`，返回分页对象 `{ "total_count": number, "data": [...] }`。

| 参数 | 类型 | 必填 | 说明 |
|---|---|---:|---|
| `enterprise_id` | number | 是 | 企业 ID。 |
| `issue_type_id` | number | 是 | 工作项类型 ID，通常先通过 `list_issue_types` 获取。 |
| `sort` | string | 否 | 排序字段：`created_at`、`updated_at`。 |
| `direction` | string | 否 | 排序方向：`asc`、`desc`。 |
| `page` | number | 否 | 页码，默认 `1`。 |
| `per_page` | number | 否 | 每页数量，默认 `20`。 |

每个状态记录的模型字段为 `id`、`title`。需要进一步按状态筛选工作项时，可将状态 ID 传给 `list_enterprise_issues.issue_state_ids`（多个 ID 以逗号分隔）。

## 用户与企业成员工具

### `get_user_info`

获取当前 MCP 授权用户信息。此工具没有业务参数；底层请求为 `GET /users`。返回用户模型字段为 `id`、`login`、`username`、`name`、`avatar_url`、`state`、`created_at`。它不是按任意用户 ID 查询用户的接口。

### `list_enterprise_members`

列出企业成员。底层请求为 `GET /{enterprise_id}/members`，返回分页对象 `{ "total_count": number, "data": [...] }`。

| 参数 | 类型 | 必填 | 说明 |
|---|---|---:|---|
| `enterprise_id` | number | 是 | 企业 ID。 |
| `ident` | string | 否 | 成员角色：`viewer`、`member`、`outsourced_member`、`human_resources`、`admin`、`super_admin`、`enterprise_owner`。 |
| `is_block` | number | 否 | 按封禁状态筛选；源码说明 `1` 表示被封禁用户。 |
| `group_id` | number | 否 | 按团队 ID 筛选。 |
| `role_id` | number | 否 | 按角色 ID 筛选。 |
| `search` | string | 否 | 搜索关键词。 |
| `sort` | string | 否 | 排序字段：`created_at`、`remark`、`role`、`occupation`、`block_status`。 |
| `direction` | string | 否 | 排序方向：`asc`、`desc`。 |
| `include_member_histories` | boolean | 否 | 是否包含已离职成员历史记录。 |
| `page` | number | 否 | 页码，默认 `1`。 |
| `per_page` | number | 否 | 每页数量，默认 `20`。 |

成员记录模型包含 `id`、`name`、`username`、`email`、`phone`、`occupation`、`remark`、`is_block`、`block_status`、`created_at`、`user` 和 `enterprise_role` 等字段。请按实际权限谨慎处理邮箱、电话等个人信息。

## 推荐调用顺序

1. 调用 `list_issue_types`，指定企业和项目，读取类型的 `id`、`title`、`category`。
2. 如需展示类型对应的状态，再用 `enterprise_id` 和类型 `id` 调用 `list_issue_type_states`。
3. 调用 `list_enterprise_issues`，指定相同的 `enterprise_id`、`program_id`，可选传入 `issue_type_id`、`issue_state_ids`、负责人等条件及分页参数。
4. 如需筛选企业成员，可调用 `list_enterprise_members`；`get_user_info` 仅返回当前授权用户资料。
5. 如需按多个类型查询，分别传入各类型 ID；`list_enterprise_issues` 的 `issue_type_id` 参数定义为字符串，源码没有注明支持逗号分隔多个类型 ID。

## 与本工作台接口的区别

工作台本地接口 `/gitee-ent-workbench/api/enterprises/{企业ID}/programs/{项目ID}/issues` 是 Host 提供的封装，不是 MCP 工具调用。当前实现以 `page`、`per_page`、`search` 读取 Gitee 项目工作项，分类查询由 Host 直接向 Gitee Enterprise API 传递 `issue_type_category`。这个底层参数经实际请求验证可按 `bug`、`task`、`requirement` 筛选并返回分类 `total_count`，但 MCP 工具 `list_enterprise_issues` 的 schema 仍未定义该参数。项目工作项统计使用独立的 Gitee `/programs/{program_id}/overview` API，该接口也未封装成当前 MCP 工具。

## 参考源码

- [`list_enterprise_issues` 参数和调用](https://github.com/oschina/mcp-gitee-ent/blob/master/operations/issues/list_issues.go)
- [`list_issue_types` 参数和调用](https://github.com/oschina/mcp-gitee-ent/blob/master/operations/issue_types/list_issue_types.go)
- [`list_issue_type_states` 参数和调用](https://github.com/oschina/mcp-gitee-ent/blob/master/operations/issue_states/list_issue_type_states.go)
- [`get_user_info` 参数和调用](https://github.com/oschina/mcp-gitee-ent/blob/master/operations/user/get_user_info.go)
- [`list_enterprise_members` 参数和调用](https://github.com/oschina/mcp-gitee-ent/blob/master/operations/members/list_ent_members.go)
- [工作项数据模型](https://github.com/oschina/mcp-gitee-ent/blob/master/operations/types/issue.go)
- [工作项类型数据模型](https://github.com/oschina/mcp-gitee-ent/blob/master/operations/types/issue_type.go)
- [工作项状态数据模型](https://github.com/oschina/mcp-gitee-ent/blob/master/operations/types/issue_state.go)
- [成员数据模型](https://github.com/oschina/mcp-gitee-ent/blob/master/operations/types/member.go)
- [分页响应数据模型](https://github.com/oschina/mcp-gitee-ent/blob/master/operations/types/basic.go)
