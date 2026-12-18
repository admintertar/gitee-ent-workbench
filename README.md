# Gitee Enterprise 项目工作台

**gitee-ent-workbench** 是面向 DSH Web 和 Desktop 的单一组合包。启用这个包即可同时加载 Host 服务和 Web Client。

- host/ 提供可恢复 OAuth 会话、Gitee 数据 API、本地凭证和企业 MCP Server 注册。
- web/ 提供企业与项目流程、DSH Workspace 绑定、三栏工作台和会话联动。
- bundle/cordis.patch.yml 是组合包应用的 DSH 配置层。
- docs/ 记录产品流程、Host API、MCP 工具和 UI 设计。

相关设计与接口文档包括 [工作台流程与 Host API](docs/web-flow-and-host-api.md)、[MCP 工作项工具](docs/mcp-issue-tools.md)、[Web Host MCP API](docs/web-host-mcp-api.md)、[侧栏插槽设计](docs/sidebar-slot-design.md)、[插槽实现计划](docs/sidebar-slot-implementation-plan.md) 和 [工作台前置引导设计](docs/pre-workbench-onboarding-design.md)。

从工作项会话调用 DSH Agent 时，Host 会读取该工作项关联的仓库，并先检查当前 DSH Workspace 下的 `repo/<仓库短名>`。缺少的仓库会在工作项上下文注入前以 Gitee SSH 地址克隆，Agent 也可调用 `ensure_work_item_repositories` 获取或重试仓库准备。工具保留目录冲突并返回状态，不覆盖已有文件。私有仓库访问使用用户在 Gitee 配置的 SSH 公钥和本机 SSH agent/config，不使用 Gitee OAuth 或企业 MCP API Token。

仓库关联路径来自项目仓库 `path_with_namespace`。只有提供完整 namespace 路径的仓库才会写入工作项会话仓库清单，以避免根据短仓库名克隆错误项目。

该仓库兼容 DSH 0.3.0-rc.3 及以上版本的插件接口。Web Client 保留 DSH 原生侧栏和设置面板。未完成企业配置时，项目概览主面板呈现引导流程。项目成功加载后，工作台展示 Gitee 项目概览、代码仓库和知识库面板，并将工作项列表放入 Workspace 浏览区。DSH 原生设置中的 Gitee 分区用于账号和企业令牌配置，同时保留其他原生设置分区和 API Key 模型配置。

## 统一 OAuth 回调

Web 和 Desktop 使用同一组由 Host 管理的 OAuth Client ID 与 Secret，保存在 DSH 本地凭证服务中，不写入浏览器 localStorage。两个 Host 使用相同的 DSH Home 时会共享这组凭据。旧版本的通用和 Desktop 专用插件配置会在 Host 启动时导入，授权页面首次提交的值也会由 Host 保存。两端使用同一个本机回调地址 `http://127.0.0.1:17878/gitee-ent-workbench/oauth/callback`。Host 在开始本机授权时按需监听该端口，Web 授权完成后返回 Web 工作台，Desktop 授权完成后通过 `dsh://open` 返回桌面端。两端若同时运行并同时发起本机 OAuth，会争用该端口，需先完成一端授权。可通过 `desktopOAuthCallbackPort` 调整回调端口；Web 和 Desktop profile 必须使用相同值。

## 安装与发布前验证

使用 Node.js 24.22.3 和 pnpm 11.28.5。DSH Web 的插件管理页支持以下两种安装方式。

- GitHub 地址填 `https://github.com/admintertar/gitee-ent-workbench.git`。若 pnpm 提示需要运行构建脚本，核对仓库和提交后允许该插件运行脚本并重试。
- 本地目录先在插件根目录运行 `npm install --no-package-lock` 生成 Host 和 Web 入口，再填写该目录的绝对路径。CLI 用户可在同一目录运行 `dsh plugin --profile web add .`。Desktop 用户先启动一次桌面应用完成初始化，完全退出后将命令中的 `web` 换成 `desktop`。

发布前在 GitHub Actions 的 **DSH install smoke** 中确认候选提交的四项检查都通过。PR、推送到 main、推送 `v*` 标签或手动运行都会触发检查。macOS 和 Windows 各用独立的 Web profile 验证 GitHub 指定提交和本地目录安装，检查组合包注册、两个入口的文件和语法，以及 Web 配置合成。

## 构建与验证

开发时的类型检查需要同级 DSH checkout 和 Node.js 24.22.3。环境需提供 tsdown 和 lightningcss。运行：

~~~sh
node scripts/build.mjs
node ../dsh/node_modules/vitest/vitest.mjs run --config host/vitest.config.ts
node ../dsh/node_modules/vitest/vitest.mjs run --config web/vitest.config.ts
npm pack --dry-run
~~~

根目录 package.json 是唯一安装入口。它导出 Host 和 Client 两个 DSH 入口，构建文件分别位于 host/lib/ 与 web/lib/。

## 本机 Web profile

隔离 profile 的 manifest 链接并启用 `gitee-ent-workbench` 组合包，本机 DSH Home 为 `/tmp/dsh-workbench-home`。启动命令如下。

~~~sh
node scripts/build.mjs
(
  cd ../dsh &&
  DSH_HOME=/tmp/dsh-workbench-home node --import tsx/esm apps/cli/src/bin.ts --profile web \
    --patch "$PWD/../gitee-ent-workbench/cordis.patch.yml" --no-open
)
~~~

本机 Web 与 Desktop 共用上述回调地址。根目录 `cordis.patch.yml` 提供本地 Web profile 覆盖，组合包配置位于 `bundle/cordis.patch.yml`。
