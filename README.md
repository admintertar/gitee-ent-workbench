# Gitee Enterprise 项目工作台

本地单人工作台插件，按 Host 和 Web 两个部分开发。

- [`host/`](host/README.md) 提供可恢复的 OAuth 会话、Gitee 页面数据 API、MCP 企业令牌配置和 `gitee-ent-workbench` MCP Server 注册。
- [`web/`](web/README.md) 提供企业/项目流程、DSH Workspace 绑定、三栏工作台和会话联动，并调用 Host API。
- [`docs/web-flow-and-host-api.md`](docs/web-flow-and-host-api.md) 记录产品流程和 Host API 契约。
- [`docs/mcp-issue-tools.md`](docs/mcp-issue-tools.md) 梳理企业 MCP 的工作项、类型、状态和用户/成员查询工具。
- [`docs/web-host-mcp-api.md`](docs/web-host-mcp-api.md) 说明 Web 如何通过 Host API 查询 Gitee 工作项、类型、状态、当前用户和企业成员。
- [`docs/sidebar-slot-design.md`](docs/sidebar-slot-design.md) 记录 Gitee 工作台如何组合 DSH 原生左侧栏插槽。
- [`docs/sidebar-slot-implementation-plan.md`](docs/sidebar-slot-implementation-plan.md) 记录左侧栏插槽改造步骤和验证方式。
- [`docs/pre-workbench-onboarding-design.md`](docs/pre-workbench-onboarding-design.md) 说明四步配置如何作为项目工作台之前的前置引导流程呈现。
- [`cordis.patch.yml`](cordis.patch.yml) 是本地 DSH Web Profile 的组合配置示例。

该仓库依赖 DSH `0.3.0-rc.2` 的插件接口。Web 插件保留 DSH 原生左侧栏和设置面板。尚未完成企业配置时，项目概览主面板集中呈现四步引导。项目成功加载后，通过 sidebar 插槽显示 Gitee 项目概览、代码仓库和知识库面板，并将工作项列表放入 Workspace 浏览区。DSH 原生设置面板中的 Gitee 分区用于账号和企业令牌设置，配置会禁用 DeepSeek 账号登录，但保留其他原生设置分区及 API Key 模型配置。构建和测试命令目前从工作区根目录运行，具体方式见 Host 与 Web README。

DSH Desktop 支持通过其 Desktop Profile 安装和激活这两个插件。Desktop OAuth 使用系统浏览器和 Host loopback 回调。Gitee OAuth 应用需登记 `http://127.0.0.1:17878/gitee-ent-workbench/oauth/callback`；普通 Web 工作台按当前 WebServer origin 使用回调地址。Desktop Host 可通过 `desktopOAuthClientId` 与 `desktopOAuthClientSecret` 配置桌面端专用 OAuth 应用，回调端口可通过 `desktopOAuthCallbackPort` 修改。

## 本机启动

先构建 Host 和 Web 插件，再通过隔离的 DSH Web profile 加载本目录的 Cordis overlay。隔离 profile 的配置副本位于 [`dsh-workbench-home/profiles/web/`](dsh-workbench-home/profiles/web/)。运行所需的 DSH Home 位于 `/tmp/dsh-workbench-home`，其中配置了 `gitee-ent-workbench-host` 与 `gitee-ent-workbench-web` 的本地链接和运行凭据。启动时需将 `DSH_HOME` 指向该目录，否则 DSH 会使用默认的 `~/.dsh` profile，无法加载 Gitee 插件。仓库内副本只保留配置，不含凭据、会话、存储、日志和 `node_modules`。需要 Node.js 24：

```sh
PATH="/tmp/dsh-node-dist/node-v24.22.3-darwin-arm64/bin:$PATH" node gitee-ent-workbench/web/scripts/build.mjs
PATH="/tmp/dsh-node-dist/node-v24.22.3-darwin-arm64/bin:$PATH" node dsh/node_modules/typescript/bin/tsc -p gitee-ent-workbench/host/tsconfig.json
(
  cd dsh &&
  DSH_HOME=/tmp/dsh-workbench-home \
  PATH="/tmp/dsh-node-dist/node-v24.22.3-darwin-arm64/bin:$PATH" \
    node --import tsx/esm apps/cli/src/bin.ts --profile web \
    --patch "$PWD/../gitee-ent-workbench/cordis.patch.yml" --no-open
)
```

启动后打开终端输出的 `http://127.0.0.1:8787/?token=...` 地址。OAuth 应用登记的回调地址需与工作台生成值完全一致：`http://127.0.0.1:8787/gitee-ent-workbench/oauth/callback`。本机 OAuth 验证 Demo 使用独立路径 `/oauth/callback`，不能直接作为工作台回调地址。
