# Gitee Enterprise 工作台开发与启动

## 启动本地工作台

仓库中的 `dsh-workbench-home/profiles/web/` 是隔离 Web profile 的配置副本，保留 profile 清单和 Cordis 配置。OAuth Client ID 和 Secret 从 `GITEE_ENT_WORKBENCH_OAUTH_CLIENT_ID`、`GITEE_ENT_WORKBENCH_OAUTH_CLIENT_SECRET` 环境变量读取。该副本不包含凭据、会话、存储、日志和 `node_modules`。

本机启动继续使用隔离的 DSH Home `/tmp/dsh-workbench-home`。它的 `web` profile 通过自身的 `cordis.patch.yml` 插入 `gitee-ent-workbench-host` 和 `gitee-ent-workbench-web`，并将插件本地链接到本仓库。启动命令还需要传入本仓库根目录的 `cordis.patch.yml`，它负责工作台的 DSH 配置覆盖。

从本仓库根目录执行以下命令构建插件并启动。需要 Node.js 24.22.3。

```sh
PATH="/tmp/dsh-node-dist/node-v24.22.3-darwin-arm64/bin:$PATH" node web/scripts/build.mjs
PATH="/tmp/dsh-node-dist/node-v24.22.3-darwin-arm64/bin:$PATH" node ../dsh/node_modules/typescript/bin/tsc -p host/tsconfig.json
(
  cd ../dsh &&
  DSH_HOME=/tmp/dsh-workbench-home \
  PATH="/tmp/dsh-node-dist/node-v24.22.3-darwin-arm64/bin:$PATH" \
    node --import tsx/esm apps/cli/src/bin.ts --profile web \
    --patch "$PWD/../gitee-ent-workbench/cordis.patch.yml" --no-open
)
```

启动后从终端输出打开带 `?token=...` 的 `dsh web` 地址。不要只运行 DSH 默认 `web` profile，也不要省略 `DSH_HOME` 或本仓库的 `--patch`，否则不会按此工作台配置加载插件。不要把启动 token 保存到文件或提交到仓库。

## 实现约定

- 修改 DSH Host/Web 插件加载方式时，保留本机 profile 对这两个插件的插入及其指向本仓库的本地链接。
- 项目运行依赖写在 `host/`、`web/` 及其测试目录中。启动配置由本仓库的 `cordis.patch.yml` 提供。
- 交付前运行 Host 与 Web 测试、Host 构建、Web 类型检查与构建，并执行 `git diff --check`。
