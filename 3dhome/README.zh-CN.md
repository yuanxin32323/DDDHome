# DDDHome

一个面向 Home Assistant 的开源 3D 户型编辑器与智能家居控制台。
你可以绘制楼层、摆放家具和设备、组织设备标签合集，并在空间化界面中控制支持的实体。

[English README](README.md) · [Home Assistant Add-on 指南](README.addon.md) · [发布清单](docs/open-source-release.md)

## 功能

- 编辑墙体、门洞、窗户、家具、区域和楼层信息，按区域绑定安防、环境传感器和地暖。
- 在平面视图、3D 视图、单层视角和全楼层预览之间切换。
- 按照照明、窗帘、环境、安防、设备进行图层管理。
- 在画布点选、平面框选或按房间筛选设备，批量调整合集成员；可单独拖动合集标签，展开时自动避让重叠标签。
- 将模型和标签绑定到 Home Assistant 的灯、窗帘、风扇、开关、传感器、场景和脚本。
- 窗帘支持打开、关闭、停止和百分比定位。
- 使用 SQLite 保存布局和 HA 连接配置，并支持浏览器导入导出。
- 对接自选视觉 AI，从户型图片或 PDF 指定页面生成可编辑的新楼层。
- 编辑模式支持桌面和平板，包含右键拖动和双指导航。

首次打开可选择「体验示例」，无需连接 HA 就能试用「南风里」的灯光场景和窗帘，查看模拟环境读数。已有户型时，在「编辑 → 新建楼层 → 起始布局」中选择「南风里」即可保留原楼层。

仓库内的户型和家具是虚构示例，不包含真实户型、真实 HA 实体 ID、令牌或浏览器恢复数据。

## 安装

以下方式任选一种。请在仓库的 `3dhome/` 子目录中运行以下应用命令。
安装详情和独立 Docker CLI 命令见 [安装指南](README.addon.md)。

### Home Assistant 应用（Add-on）

适用于带 Supervisor 的 Home Assistant（amd64、aarch64）。在「设置 → 应用 → 安装应用 → ⋮ → 仓库」
添加已发布的仓库 URL，或把干净发布包中的 `3dhome/` 文件夹复制到 HA 的 `local_apps` 共享目录
（旧版为 `addons`），再检查更新。安装 **DDDHome**、启动并打开 Web UI。

Ingress 内部监听 28256，不需要映射宿主机端口。数据库位于 `/data/home.sqlite`，
请通过 Home Assistant 备份应用。插件使用 Ingress 登录会话和 Supervisor 提供的服务端身份
自动连接 HA，无需填写地址或长期令牌。该身份权限较高，只应向可信管理员开放。

### Docker Compose

独立部署（Docker 或 Node.js）请在应用设置中填写浏览器可访问的 HA 地址与低权限账户的长期令牌。
此模式下，已授权的浏览器会使用该令牌连接 HA。

在包含 `compose.yaml` 的目录，首次安装先将 `.env.example` 复制为 `.env`，
在文件内填写强密码 `APP_PASSWORD`（不是 HA 令牌），然后运行：

```sh
docker compose up -d --build
docker compose ps
```

访问 <http://127.0.0.1:28256>，用户名 `3dhome`。默认只允许从本机访问。
数据库保存在挂载到 `/data` 的命名卷中；使用 `docker compose down` 停止，勿加 `-v`。
升级前备份，更新源码后在同一目录重新执行启动命令。

## 本地开发

依赖：Node.js 24+ 和 npm。服务端使用 Node 内置 SQLite，无需 Python 或额外数据库服务。

```bash
npm ci
npm start
```

打开 <http://127.0.0.1:28256>。开发服务默认只监听本机，数据库位于 `data/home.sqlite`。
不要直接用 `file://` 打开 `index.html`，ES Module 和 SQLite API 需要 HTTP 服务。

仅支持 v5 户型（`floors` / `zones`），不迁移旧版数据库或旧格式 JSON。需要重新开始时请使用独立的空数据目录或卷。

更新前请保存或导出未提交的编辑，停止旧服务并保留原数据库；`DATA_DIR` 和 `DB_PATH` 仍可指定数据目录或数据库路径。不要让两个服务同时写入同一个数据库。

独立部署到网络时必须设置 `APP_PASSWORD` 并使用 HTTPS 反向代理；服务会拒绝未认证的非本机访问。

操作路径见 [日常控制与编辑工具](docs/home-tools.md)；导入与备份见 [布局恢复](docs/layout-recovery.md)。

## AI 户型建模

进入编辑模式，点击左侧「AI 建模」。设置 OpenAI 兼容 API 根地址、密钥和支持图片的模型，上传
PNG/JPG/WebP 或选择 PDF 的一页，检查自动裁切范围。可仅识别结构（一轮），或先结构再家具
（默认两轮，每轮可能计费）。确认一段真实尺寸，对照 3D 预览后生成新楼层。已有楼层和 HA 绑定保留。
密钥只保存在 Node 服务端，PDF 在浏览器本地转图。使用限制、任务恢复、隐私和合成样本评估见
[AI 建模说明](docs/ai-modeling.md)。实际识别质量取决于所选模型，需要核对后应用。

## 测试

```bash
npm test
npm run test:security
npm run test:ingress
npm run test:ai:e2e
```

工作台浏览器专项按 [测试说明](docs/testing.md) 选择。历史全量 E2E 的部分路径仍使用旧版编辑控件，
专项通过不代表全量套件通过。

测试使用隔离的临时布局和模拟 HA 通信，不读取或修改用户真实 SQLite 数据库和 Home Assistant 实例。
真实 Docker 构建及 Supervisor 安装需要相应环境。

## 项目结构

| 路径 | 说明 |
| --- | --- |
| `index.html` | 应用入口和 import map |
| `js/` | Three.js 场景、编辑器、视图、标签、设备和存储模块 |
| `css/` | 响应式界面和空间标签样式 |
| `server.mjs` / `server/database.mjs` | Node HTTP、认证、SQLite 保存与恢复 |
| `server/ai-service.mjs` / `server/ai-geometry.mjs` | AI 网关、任务、几何校验和原子新增楼层 |
| `scripts/` | 单元、安全、浏览器和发布检查 |
| `docs/` | 架构、测试、恢复和发布说明 |

## 提交与发布

开发、测试和发布使用同一份源码。在仓库根目录审查暂存内容，在应用目录运行
`npm run release:check`。建议先检查钩子内容，再从仓库根目录运行
`git config --local core.hooksPath .githooks` 启用自动检查。见[开源发布清单](docs/open-source-release.md)。

## 安全和隐私

不要提交 `data/`、`.env`、SQLite 数据库、截图、浏览器导出文件或 HA 令牌。受保护的设置接口
供认证后的应用使用，并不是身份认证系统。发布 fork 前请阅读 [开源发布清单](docs/open-source-release.md)。

## 开源许可

Copyright (c) 2026 yuanxin32323 and contributors.

你可以依照 [GNU Affero 通用公共许可证第 3 版](LICENSE)（仅限第 3 版，`AGPL-3.0-only`）
修改和再分发 DDDHome。本软件不提供任何担保。

如果你修改了 DDDHome，须向所有通过网络与修改版远程交互的用户显著提供免费获取该版本对应源代码的入口（第 13 条）。
第三方组件仍适用[各自的许可证](THIRD_PARTY_NOTICES.md)。
