# Host

该 Host 是根目录 `gitee-ent-workbench` 组合包的一部分，和 Web Client 共用一个 DSH 插件行。

Host 是 DSH 进程中的 Cordis 插件。它负责 OAuth 回调和可跨进程恢复的本机会话、Gitee 企业/项目数据 API、OAuth 会话与 MCP 企业令牌的本机凭证存储，以及 `mcp-gitee-ent` Server 的注册。

路由、请求/响应字段、认证状态和项目数据读取行为以[工作台 Web 流程与 Host 接口文档](../docs/web-flow-and-host-api.md)为准。

OAuth Client ID 与 Secret 可在插件配置中预设为 `oauthClientId` 和 `oauthClientSecret`。Secret 字段按敏感配置处理；状态接口只返回 Client ID 提示和 `oauthSecretConfigured` 布尔值。未预设 Secret 时，Web 页面要求用户输入。Desktop 可通过 `desktopOAuthClientId`、`desktopOAuthClientSecret` 与 `desktopOAuthCallbackPort` 配置桌面 OAuth。本机 Web 和 Desktop 使用同一个 `http://127.0.0.1:17878/gitee-ent-workbench/oauth/callback` 地址，Host 按需启动共享回调监听器。

MCP 企业令牌使用 DSH 本地凭证项 `GITEE_ENT_MCP_ACCESS_TOKEN`。OAuth 会话记录使用 `GITEE_ENT_WORKBENCH_OAUTH_SESSIONS`，浏览器 Cookie 只包含随机会话 ID。OAuth 会话过期或用户登出后从本机凭证中移除。Host API 与 DSH MCP Manager 通过同一 MCP 凭证项访问企业数据。

本地项目目录、Workspace 绑定和 DSH 会话由 Web Client 调用 DSH 客户端 API 管理，Host 不持有本地路径。

在根目录通过 `node scripts/build.mjs` 构建两侧入口，运行 Host 集成测试：

```sh
node ../dsh/node_modules/vitest/vitest.mjs run --config host/vitest.config.ts
node ../dsh/node_modules/typescript/bin/tsc -p host/tsconfig.json
```
