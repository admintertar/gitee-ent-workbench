# Host

该 Host 是根目录 `gitee-ent-workbench` 组合包的一部分，和 Web Client 共用一个 DSH 插件行。

Host 是 DSH 进程中的 Cordis 插件。它负责 OAuth 回调和可跨进程恢复的本机会话、Gitee 企业/项目数据 API、OAuth 会话与 MCP 企业令牌的本机凭证存储，以及 `mcp-gitee-ent` Server 的注册。

路由、请求/响应字段、认证状态和项目数据读取行为以[工作台 Web 流程与 Host 接口文档](../docs/web-flow-and-host-api.md)为准。

OAuth Client ID 与 Secret 由 Host 统一管理，并作为版本化记录保存在 DSH 本地凭证项 `GITEE_ENT_WORKBENCH_OAUTH_CLIENT` 中。旧配置中的 `oauthClientId`、`oauthClientSecret`、`desktopOAuthClientId` 和 `desktopOAuthClientSecret` 会在 Host 启动时导入记录。用户首次从 Web 或 Desktop 发起授权时填写的值也由 Host 保存，使用同一个 DSH Home 的 Web 与 Desktop Host 共用该配置。状态接口只返回 Client ID 提示和 Secret 是否已配置，不返回 Secret。Host API 在初次设置时接收页面提交值，浏览器只将其保留在当前表单状态，Client ID 与 Secret 均不写入 localStorage。本机 Web 和 Desktop 使用同一个 `http://127.0.0.1:17878/gitee-ent-workbench/oauth/callback` 地址，Host 按需启动共享回调监听器。

MCP 企业令牌使用 DSH 本地凭证项 `GITEE_ENT_MCP_ACCESS_TOKEN`。OAuth 会话记录使用 `GITEE_ENT_WORKBENCH_OAUTH_SESSIONS`，包括 access token、refresh token 和本机到期元数据，浏览器 Cookie 只包含随机会话 ID。Host 按 Gitee 返回的 `expires_in` 记录 access token 有效期，并在剩余有效期小于等于原有效期一半时尝试续期。Gitee 文档说明 access token 有效期为一天，缺少 `expires_in` 时按 24 小时记录。刷新时轮换的 refresh token 会与新 access token 一并持久化。Host 每分钟检查一次到期时间，收到会话请求时也会立即刷新已到阈值的令牌。旧会话没有 refresh token 时仍按原到期时间失效。会话过期或用户登出后从本机凭证中移除。Web Cookie 的有效期为一年，并在会话状态或企业列表请求中续期，以便 Web 会话可以跨 access token 续期继续使用，Host 仍会逐次校验本机会话是否有效。Host API 与 DSH MCP Manager 通过同一 MCP 凭证项访问企业数据。

本地项目目录、Workspace 绑定和 DSH 会话由 Web Client 调用 DSH 客户端 API 管理，Host 不持有本地路径。

从工作项创建的会话由 Host 在 `agent/pre-step` 中注入独立的 `<system-reminder>` 消息，消息来源为 `gitee-work-item-context`。工作项信息与引用正文保存在工作项会话绑定中。已提交且仍在模型上下文中的相同提醒会被去重，提醒被会话压缩移除后会在后续步骤重新注入。新的工作项快照会声明替代此前版本，绑定移除后会注入清空提醒。正文继续以 JSON 字符串引用，并转义提醒结束标签。

工作项绑定还保留项目关联仓库的完整 namespace path。`agent/pre-step` 在继续模型步骤前检查并通过本机 `git clone` 准备工作区 `repo/<仓库短名>`。Agent 可调用 `ensure_work_item_repositories` 获取状态或重试克隆。源站固定为 `gitee.com` SSH，不将 OAuth 和 MCP API 凭证传给 Git。已有同名非仓库目录、软链接或 origin 不匹配时会返回路径冲突，不会覆盖目录。新克隆先写入临时目录并校验 origin 后移动到目标路径。

在根目录通过 `node scripts/build.mjs` 构建两侧入口，运行 Host 集成测试：

```sh
node ../dsh/node_modules/vitest/vitest.mjs run --config host/vitest.config.ts
node ../dsh/node_modules/typescript/bin/tsc -p host/tsconfig.json --noEmit
```
