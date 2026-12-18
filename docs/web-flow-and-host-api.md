# Gitee 项目工作台 Web 流程与 Host 接口

## 页面目标

用户启动本机工作台并打开浏览器后，工作台检查 Gitee 授权状态和 MCP 企业令牌状态。若授权已建立且浏览器记得上次打开的企业项目，工作台直接尝试恢复项目；否则引导用户完成授权、选择企业和项目。进入项目后，页面使用项目数据填充三栏工作区。

OAuth 授权、选择企业、配置 MCP 企业令牌/选择企业项目、绑定本地项目根目录组成进入项目工作台前的前置引导阶段。四步进度与当前步骤内容在项目概览的 `main` 面板中呈现，不属于 DSH 左侧栏。前置页面的用户体验和 DSH 承载方案见[前置引导页设计](pre-workbench-onboarding-design.md)。

首版页面采用 DSH 原生三栏布局。左侧栏沿用 DSH 原生外壳。设置和恢复阶段只注册项目概览导航入口，并在概览页面中呈现四步引导。成功进入项目工作台后，导航区显示项目概览、代码仓库、知识库三个 Gitee 面板，Workspace 浏览区显示项目需求、任务和缺陷列表。代码仓库面板展示项目关联仓库。中栏显示 DSH 会话。右栏暂作测试结果、Bug 和运行信息的占位区域。

本文记录我们讨论确定的页面流程，并据此约定 Host 职责和接口。具体控件由 Web 实现时细化。

## 首次进入和项目恢复

### 启动检查

页面加载后调用 `GET /gitee-ent-workbench/api/status`，同时读取最近项目及本地目录绑定。

| 当前状态 | 页面行为 |
|---|---|
| 尚未完成 Gitee 授权 | 显示“使用 Gitee 授权”按钮 |
| 已授权、MCP 企业令牌已配置、有最近项目 | 直接加载最近项目，并恢复本地目录和工作台 |
| 已授权、有最近项目、缺少 MCP 企业令牌 | 进入令牌配置步骤，保存成功后继续恢复该项目 |
| 已授权、尚未选择项目 | 显示企业与项目选择流程 |

恢复过程中按具体失败原因处理。OAuth 过期时重新授权，企业令牌失效时回到令牌配置，项目不存在或无访问权限时回到项目选择，本地目录不可用时重新选择目录。网络错误保留最近项目绑定，并提供重试入口。

### 授权与选择项目

1. 用户点击授权按钮后，页面调用 `POST /gitee-ent-workbench/api/oauth/start` 并跳转到返回的 Gitee 授权地址。
2. 本机 Web 和 DSH Desktop 都使用 `http://127.0.0.1:17878/gitee-ent-workbench/oauth/callback`。Host 按需启动共享回调监听器，以内存中的一次性 state 区分授权流程并兑换 OAuth Token。Web 回调完成后返回 Web 工作台，Desktop 回调落地页使用 `dsh://open` 唤回桌面端，桌面页面通过已认证的 DSH Host API 轮询授权状态。两端同时发起本机 OAuth 会争用共享回调端口。远程 Web profile 仍按其 WebServer origin 生成回调地址。
3. 页面重新执行启动检查。有最近项目时继续恢复；首次使用时读取企业列表，由用户选择企业。
4. 选择企业后，若 MCP 企业令牌尚未配置，页面提示用户在 Gitee 企业 MCP 页面创建或复制令牌，再粘贴保存。页面通过同源 `POST /gitee-ent-workbench/api/mcp-credential` 交给 Host。Host 保存到本机凭证服务，响应只包含配置状态。
5. 页面使用企业 ID 读取项目列表，用户选择需要打开的业务项目。
6. 首次打开该项目时，用户通过 DSH Workspace Client 选择本地项目根目录并创建 Workspace。Web 保存企业、项目、本地目录和 Workspace 的关联。
7. 项目与目录绑定完成后，进入三栏工作台并加载项目数据。选择工作项后，中栏打开相应的 DSH 会话，带入工作项上下文。

### 本地项目目录

每个业务项目分别选择本地根目录，前端、后端和移动端仓库可以放在同一根目录下。

```text
XXX管理平台/
├── frontend/
├── backend/
└── mobile/
```

选择的位置为 `XXX管理平台/`。不同项目可以放在不同磁盘或父目录。重新打开项目时复用已保存的绑定；目录失效时只需重新选择该项目的目录。仓库克隆入口保留为后续界面功能，当前 Host 尚未实现克隆。

### 状态保存与当前实现缺口

浏览器可持久化最近项目的企业 ID、项目 ID、本地根目录、Workspace ID 和 UI 偏好。OAuth Client ID、OAuth Client Secret、OAuth Token 和 MCP 企业令牌均由 Host 管理，并保存在 DSH 本机凭证服务。使用相同 DSH Home 的 Web 与 Desktop Host 共用这些凭据。OAuth Client ID 只通过状态接口作为表单提示返回，不保存在浏览器 localStorage；Client Secret 不通过状态接口返回。

Host 将 OAuth 会话记录保存在 DSH 本机凭证服务中，记录包含随机 Cookie 会话 ID 或桌面会话标记、OAuth Token、用户摘要和到期时间。普通浏览器只持有随机 HttpOnly Cookie。Desktop 的回调结果由 DSH Desktop Provider 验证的 owner Peer 读取，不依赖 Electron WebView Cookie。Host 重启后若会话尚未过期，可恢复登录；会话过期或用户登出时删除记录。Gitee OAuth 不提供的 refresh token 不作假设，授权过期后重新授权。

项目及本地目录绑定属于 DSH Web Client 状态。Web 使用 DSH Workspace Client 的目录选择与 Workspace 创建/打开能力，并保存企业 ID、项目 ID、本地目录与 Workspace ID 的映射。Host 不接收或自行解析浏览器选择的本地目录路径。

## Web 与 Host 的职责

| 部分 | 职责 |
|---|---|
| `web/` | 授权与令牌配置页面、企业和项目选择、DSH Workspace 目录选择与项目绑定、最近项目恢复、三栏布局、会话启动及工作项上下文 |
| `host/` | OAuth 会话和凭证管理、Gitee API 与 MCP 接入、项目和工作项数据读取 |

Web 从页面状态和用户操作调用 Host。Host 提供相应能力，接口设计跟随上述用户流程。

## 项目数据加载

Host 为项目详情、关联仓库、项目概览统计和项目工作项提供读取接口。首次加载项目时，项目详情、关联仓库、overview 与全部工作项第一页并行读取。工作项分页结果在 Web 按企业、项目、分类、搜索词和页码缓存。项目工作台仍会每 5 分钟发起一次自动刷新，切换离开或关闭工作台后停止定时刷新。

项目数据接口使用 MCP 企业令牌。项目关联仓库通过 Enterprise Programs API 的 `GET /{enterprise_id}/programs/{program_id}/projects` 获取。错误信息不会回传令牌或 Gitee 原始响应中的敏感内容。

## Host API 契约

除 OAuth callback 外，以下接口均要求 DSH owner Peer。JSON API 统一使用 `Cache-Control: no-store`。错误统一返回 `{ "error": { "code": "...", "message": "..." } }`。

| 方法与路径 | 请求 | 成功响应 |
|---|---|---|
| `GET /gitee-ent-workbench/api/status` | 无 | `{ "connected": false, "user": null, "oauthExpiresAt": null, "mcpTokenConfigured": false, "oauthClientId": null, "oauthSecretConfigured": false }`，授权时返回用户摘要和 ISO 格式 `oauthExpiresAt`。Host 凭证服务中有 OAuth 配置时返回 Client ID 提示及 Secret 是否已配置 |
| `POST /gitee-ent-workbench/api/oauth/start` | 可选 `{ "clientId", "clientSecret" }`。省略字段或传空字符串时使用 Host 凭证服务中保存的值。有效授权启动时，Host 保存提交的新 Client ID 与 Secret | `{ "authorizationUrl", "redirectUri" }` 并设置 OAuth state Cookie |
| `GET /gitee-ent-workbench/oauth/callback` | Gitee 提供 `code`、`state` 或错误参数 | 校验 state，设置或清除 Cookie，返回 `200` HTML 落地页并导航回工作台 |
| `POST /gitee-ent-workbench/api/oauth/logout` | 无 | `{ "ok": true }` 并清除工作台会话 |
| `GET /gitee-ent-workbench/api/enterprises` | 无 | `{ "enterprises": [...] }` |
| `POST /gitee-ent-workbench/api/mcp-credential` | `{ "token" }` | `{ "configured": true }` |
| `DELETE /gitee-ent-workbench/api/mcp-credential` | 无 | `{ "configured": false }` |
| `GET /gitee-ent-workbench/api/enterprises/:enterpriseId/programs` | 可选 `page`、`per_page` | `{ "programs": [...] }` |
| `GET /gitee-ent-workbench/api/enterprises/:enterpriseId/programs/:programId` | 无 | `{ "program", "repositories", "overview", "loadedAt" }`，其中 overview 保留 Gitee overview 响应 |
| `GET /gitee-ent-workbench/api/enterprises/:enterpriseId/programs/:programId/overview` | 无 | `{ "overview", "loadedAt", "cached": false }`，用于重新读取项目工作项总数和分类数量 |
| `GET /gitee-ent-workbench/api/enterprises/:enterpriseId/programs/:programId/issues` | 可选 `page`、`per_page`、`search`、`category`，默认每页 20 项 | `{ "issues", "page", "perPage", "hasMore", "loadedAt" }`；`category` 可为 `requirement`、`task` 或 `bug`，Host 映射为 Gitee 的 `issue_type_category` 筛选参数。`issues` 保留 Gitee 分页响应，其中 `total_count` 是当前查询的总数 |
| `GET /gitee-ent-workbench/api/enterprises/issues` | 必填 `enterprise_id`；可选 MCP 工作项筛选和分页参数 | `{ "issues", "cached": false }`，`issues` 保留 Gitee `total_count` / `data` 分页响应 |
| `GET /gitee-ent-workbench/api/issue-types` | 必填 `enterprise_id`；可选 `search`、`sort`、`direction`、`program_id`、`scope`、`category`、`page`、`per_page` | `{ "types", "cached": false }` |
| `GET /gitee-ent-workbench/api/enterprises/:enterpriseId/issue-states` | 必填查询参数 `issue_type_id`；可选 `sort`、`direction`、`page`、`per_page` | `{ "states", "cached": false }` |
| `GET /gitee-ent-workbench/api/user` | 无 | `{ "user", "cached": false }`，返回当前 MCP 授权用户 |
| `GET /gitee-ent-workbench/api/enterprises/:enterpriseId/members` | 可选 `ident`、`is_block`、`group_id`、`role_id`、`search`、`sort`、`direction`、`include_member_histories`、`page`、`per_page` | `{ "members", "cached": false }` |

新增 MCP 数据 Host API 的 Web 调用方法、参数类型和示例见 [`web-host-mcp-api.md`](web-host-mcp-api.md)。新接口使用同一个本机 MCP 企业令牌，不返回令牌。原项目工作项路由保持兼容，面向完整筛选场景的 `enterprises/issues` 路由对应 MCP 工具的企业级工作项 API。

侧栏数量使用项目 overview 的 `issues_count`、`features_count`、`tasks_count` 和 `bugs_count`。选择分类后，Host 以 `issue_type_category` 参数直接请求对应分页。Web 对无关键字的列表总数与 overview 数量做一致性检查，发现差异时重新读取 overview 和当前列表一次，并清除项目工作项分页缓存。关键字搜索结果数量使用列表自身的 `total_count`，不与项目全量统计比较。

未授权 API 返回 `gitee-unauthorized`。OAuth API 返回 `gitee-oauth-invalid` 表示 OAuth 凭证失效。项目 API 返回 `mcp-token-required` 表示尚未配置企业 MCP 令牌，返回 `mcp-token-invalid` 表示令牌已失效。Gitee 返回 403 时以 `gitee-forbidden` 表示当前凭证缺少资源权限。

上表接口由 Host 提供。Desktop 环境下，状态接口额外返回 `desktop`、`oauthRedirectUri` 和 `oauthResult`，用于展示固定 loopback 回调地址并让工作台在系统浏览器授权期间轮询结果。Web 自行调用 DSH Workspace 与会话客户端，保存最近项目、本地目录与 Workspace 绑定，并启动带工作项上下文的 DSH 会话。Host 不需要重复保存这些客户端状态。

统一 OAuth callback 是匿名路由，只接受允许的 Host、可信导航来源及进行中的一次性授权流程。远程 Web 授权使用 HttpOnly state Cookie；本机 loopback 回调使用 Host 内存中的一次性 state 校验。Desktop 会话只由 DSH Desktop Provider 认证出的同一 owner Peer 读取。JSON API 除 callback 外要求 owner Peer，写操作拒绝与 DSH Web origin 不匹配的 `Origin`。MCP 企业令牌只由 Host 传给 Gitee API 或 MCP Server，不出现在接口响应中。

## 统一 OAuth 回调端口

DSH Desktop 默认 Host 端口为动态分配值，因此本机 OAuth 使用独立的共享回调端口。Host 默认绑定 `127.0.0.1:17878`，本机 Web 和 Desktop 共用该端口。可通过 Host 插件配置 `desktopOAuthCallbackPort` 调整，端口需在 1024 至 65535 之间，修改时必须在 Web 与 Desktop profile 配置相同值。若端口被占用，授权启动会显示统一回调地址不可用，不会启动外部授权。

统一回调地址默认是 `http://127.0.0.1:17878/gitee-ent-workbench/oauth/callback`。Web 与 Desktop 从同一 Host 凭证项 `GITEE_ENT_WORKBENCH_OAUTH_CLIENT` 读取 OAuth Client ID 与 Secret。旧版本插件配置中的通用值和 Desktop 专用值会在启动时导入，后续修改会写入共享凭证项。使用不同 DSH Home 的 Host 各自保存一份配置。Client Secret 仅由 Host 读取和使用。

## MCP Server 接入

Gitee Host 插件在其生命周期内向 DSH MCP Manager 注册 `gitee-ent-workbench` Server，默认使用 stdio。Agent 工具名使用 `mcp__gitee-ent-workbench__...`：

```ts
ctx.mcpManager.register('gitee-ent-workbench', {
  transport: 'stdio',
  command: 'npx',
  args: ['-y', '@gitee/mcp-gitee-ent'],
  env: {
    GITEE_ENT_MCP_ACCESS_TOKEN: '${credential:GITEE_ENT_MCP_ACCESS_TOKEN}',
  },
  toolLoading: 'on-demand',
})
```

MCP Manager 和 Host Gitee API 路由读取同一个 DSH 本地凭证项。项目和工作项列表由工作台 Host API 提供给页面，Gitee MCP 工具提供给 DSH Agent 执行工作项、读写评论和访问知识库。

## 首版验收

- 未授权时显示授权入口，完成 OAuth 后可重新读取状态和企业列表。
- 有授权但没有 MCP 企业令牌时显示配置步骤，成功保存后仅返回配置状态。
- 可选择企业及项目，首次打开项目时可选择容纳多个仓库的本地根目录。
- 已有有效授权和最近项目时直接恢复工作台；目录不可用时引导重新选择。
- 工作台进程重启后可恢复未过期 OAuth 会话。最近项目及目录/Workspace 绑定由 Web 侧恢复。
- 项目首次加载能显示项目详情、关联仓库、需求/任务/缺陷和加载时间。
- 每次项目、仓库和工作项读取都会向 Gitee 发起新请求，工作台离开时停止自动刷新定时器。
- 进入项目后显示左栏项目工作项、中栏 DSH 会话入口、右栏占位区。
