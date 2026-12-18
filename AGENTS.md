# Gitee Enterprise 工作台组合包开发与启动

本仓库根目录包 gitee-ent-workbench 是唯一的 DSH 安装项，提供 Host 与 Web Client 两个入口。Host 与 Web 源码、测试和构建配置分别保留在 host/ 和 web/。

## 仓库边界与修改隔离

- 只能修改本插件仓库 `gitee-ent-workbench` 中的文件。旁边的 `../dsh` 是独立的 DSH 项目，仅用于本地调试和只读查询代码。不得修改 DSH 项目的源码、配置、依赖、测试、文档或其他仓库文件，也不得在其中生成或清理文件。
- 所有插件仓库内的修改都必须在独立的 Git worktree 中完成，包括代码、测试、配置和文档。每项工作使用插件仓库的单独分支和 worktree，不在主工作区直接修改。
- 使用 DSH 进行本地调试时，将运行时数据和生成物放在 `/tmp` 等插件仓库与 DSH 仓库之外的位置，避免调试过程改动 `../dsh` 工作树。
- 每次完成修改后，都要在回复用户时说明本次修改所在的 Git 分支、修改的文件，以及本次提交所做的内容。

## 本地构建和启动

仓库中的 dsh-workbench-home/profiles/web/ 是隔离 Web profile 的配置副本。OAuth Client ID 和 Secret 由 Host 保存至 DSH 本机凭证项 `GITEE_ENT_WORKBENCH_OAUTH_CLIENT`。旧版本通用字段和 Desktop 专用字段、环境变量只用于导入共享凭证项。该副本不包含凭据、会话、存储、日志和 node_modules。

本机启动继续使用隔离 DSH Home /tmp/dsh-workbench-home。它的 web profile 启用 gitee-ent-workbench 组合包；根目录 cordis.patch.yml 提供本地 Web profile 覆盖。

从本仓库根目录构建并启动，需要 Node.js 24.22.3：

~~~sh
node scripts/build.mjs
(
  cd ../dsh &&
  DSH_HOME=/tmp/dsh-workbench-home \
  node --import tsx/esm apps/cli/src/bin.ts --profile web \
    --patch "$PWD/../gitee-ent-workbench/cordis.patch.yml" --no-open
)
~~~

启动后从终端输出打开带 ?token=... 的 DSH Web 地址。不要省略 DSH_HOME 或本仓库的 --patch，否则 DSH 不会按此工作台配置加载组合包。不要把启动 token 保存到文件或提交到仓库。

## DSH Desktop 安装

Desktop 第一次启动会创建 `desktop` profile。关闭 Desktop 后，可在本仓库根目录运行 `dsh plugin --profile desktop add .` 安装本地组合包。使用 Git 分支安装时，将 `.` 换成该分支的 Git URL。Desktop OAuth 通过系统浏览器授权，Gitee OAuth 应用需登记 `http://127.0.0.1:17878/gitee-ent-workbench/oauth/callback`。Client ID 和 Secret 在 Web 或 Desktop 首次授权时保存到 Host 的 DSH 本机凭证库。使用同一 DSH Home 的 Host 共用配置。

## 实现约定

- DSH 插件加载配置由 bundle/cordis.patch.yml 提供；本地 Web profile 覆盖由根目录 cordis.patch.yml 提供。
- profile 只插入 gitee-ent-workbench 一行。Host 和浏览器 Client 都由根包的 manifest 入口加载。
- 项目运行依赖、源码和测试继续按职责放在 host/、web/ 中。
- 交付前运行 node scripts/build.mjs、Host 与 Web 测试、Web 类型检查、npm pack --dry-run 和 git diff --check。
