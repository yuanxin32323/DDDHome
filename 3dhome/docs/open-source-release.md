# 开源发布清单

## 单仓库与公开边界

`main` 是开发和发布的共同来源。根目录提供 HA 仓库元数据，`3dhome/` 是应用、安装和测试目录。
只提交明确要公开的源码。忽略规则不影响已跟踪或已提交的数据；不要合并任何含私人资料的历史。

- 应用为 Node.js 24+、Three.js 和内置 SQLite，使用虚构示例；不得附带真实布局、浏览器数据或凭据。
- Git 忽略 `data/`、数据库和备份、`.env` 与本地配置、日志、测试产物和原型。
  `config.yaml`、`repository.yaml` 是公开 HA 元数据，`.env.example` 只提供空值。
- 独立部署的 HA 配置保存在 SQLite，长期令牌会提供给已授权的应用浏览器。插件仅在服务端使用 Supervisor 令牌，不保存至 SQLite。AI 密钥仅在服务端使用。
  数据卷和备份均按敏感文件保护。共享日志前请检查地址、请求头和用户数据。
- 发布前确认 `config.yaml` 中的应用版本、支持架构，以及与 `repository.yaml` 一致的公开 URL。
  HA 更新依赖版本号递增。使用 fork 时同步检查安装文档。

## 检查提交与版本

1. 在根目录查看 `git status --short --branch`。审阅 `.githooks/pre-commit` 后，每次新克隆执行一次
   `git config --local core.hooksPath .githooks`。若已有自定义钩子，先整合检查，勿直接覆盖。
2. 进入 `3dhome/`，使用 Node.js 24+ 执行 `npm ci`、`npm test`、`npm run test:ingress`、
   `npm run test:workflows` 和受影响功能的[专项验证](testing.md)。
3. 只暂存审查过的公开路径。回到根目录执行 `git diff --cached --check`、`git diff --cached`
   和 `node 3dhome/scripts/check-release.mjs`。钩子使用同一脚本读取 Git 暂存区，检查白名单、文件模式、
   常见敏感格式、本地模块和文档链接、首页资源、许可、配置与部署约束。新增合法目录或文件类型时须审查并更新白名单。
4. 以适当的公开身份提交；用 `node 3dhome/scripts/check-release.mjs --head` 核验已提交版本。
   正式发布时在已核验的提交打版本标签，版本与 `3dhome/config.yaml` 一致。
   需要分发 ZIP 时，用 `git archive` 从对应标签生成，不要复制本机工作区。
5. 本地钩子不检查历史或每一种密钥，不能替代人工审查。发现已公开凭据时应立即撤销并轮换，另评估历史清理。

## 安装验证

1. 参照 [安装指南](../README.addon.md) 进行独立测试，使用临时数据卷和合成账号，不挂载真实数据库。
2. Docker：未设密码时 Compose 应拒绝启动；设置后仅映射 `127.0.0.1:28256`。
   验证未认证请求被拒、认证后 `/api/health` 正常，保存示例布局后重建容器能读回。
3. HA：验证商店发现、构建、启动、Ingress 进入、设置保存和备份恢复。
   只接受来自 Supervisor 的连接，不额外发布宿主机端口。
4. 记录实际环境和测试结果。模拟前缀代理、配置校验和浏览器自动化不能替代真实 Docker 或 Supervisor；
   其他回归范围见 [测试说明](testing.md)。

## 许可

DDDHome 使用 [AGPL-3.0-only](../LICENSE)。仓库、应用和镜像均须保留许可证、版权及
[第三方声明](../THIRD_PARTY_NOTICES.md)。发布修改版时按许可证标明修改和日期。
按第 13 条向所有通过网络与修改版交互的用户显著提供免费获取该版本对应源代码的入口；
保留版本匹配的完整源代码、构建与安装脚本，不能仅依靠不断变动的默认分支。
