# DDDHome · Home Assistant & Docker

A 3D floor-plan editor and smart-home dashboard for Home Assistant.
Draw rooms, place models, and control devices from the same floor plan.
The sample home is fictional; you can try the editor without connecting Home Assistant.

[中文说明](README.zh-CN.md) · [English manual](README.md) · [AI 建模](docs/ai-modeling.md)

## Home Assistant 应用 / Add-on

需要带 Supervisor 的 Home Assistant（如 HA OS），支持 amd64 和 aarch64。
以下两种方式任选一种。首次安装会在 HA 主机上构建镜像，需要联网拉取 Node 基础镜像和 npm 依赖。

- **商店安装**：在「设置 → 应用（旧称加载项）→ 安装应用 → ⋮ → 仓库」添加仓库的 Git URL。
  本项目地址为 `https://github.com/yuanxin32323/DDDHome`；使用分支或 fork 时请替换为实际地址。
- **本地安装**：无需发布到 GitHub。把干净发布包中的 `3dhome/` 目录完整复制到 HA 的
  `local_apps` 共享目录（旧版为 `addons`），包括隐藏文件。确认
  `/local_apps/3dhome/config.yaml` 和 `Dockerfile` 同级，中间没有多套一层目录。
  回到商店，点「⋮ → 检查更新」，在本地应用中查找。

安装 **DDDHome**，启动后点「打开 Web UI」。面板默认限管理员显示。
应用只接受 Supervisor 转发的 Ingress 请求，内部端口为 **28256**，不映射到宿主机。
打开后自动连接当前 Home Assistant，不用填写 HA 地址、账号密码或长期令牌。插件设置里可断开或重新连接。
布局及配置保存在 Supervisor 管理的 `/data/home.sqlite`，更新前请备份应用数据。
仅支持 v5 户型（`floors` / `zones`），不迁移旧版户型。

DDDHome 的安装目录和 HA 标识仍为 `3dhome`。升级时请保留原目录和 Docker 数据卷名称。

不要把开发目录、`.git`、`.env`、`node_modules` 或本地数据库复制到 HA。

**English:** On Home Assistant OS, add the published Git repository URL in
**Settings → Apps (Add-ons) → Install app → ⋮ → Repositories**, or copy the clean
`3dhome/` folder into the `local_apps` share (formerly `addons`) and check for updates.
Install **DDDHome**, start it and select **Open Web UI**. The first build requires internet access.
Use authenticated Ingress, not a host port. The app connects to Core automatically;
you do not need to create a token. Back up the app in Home Assistant.

## Docker Compose

在含 `compose.yaml` 的目录运行以下命令（从仓库根目录先 `cd 3dhome`）。首次安装将
`.env.example` 复制为 `.env`，在文件内填写独立的强密码 `APP_PASSWORD`，不要使用 HA 令牌。
已有 `.env` 时请保留原配置。

From the folder containing `compose.yaml`, copy `.env.example` to `.env` **once**,
set a unique `APP_PASSWORD`, then run:

```sh
docker compose up -d --build
docker compose ps
```

打开 <http://127.0.0.1:28256>，用户名 `3dhome`，密码为上面设置的值。
命名卷挂载至 `/data`。停止用 `docker compose down`，不要加 `-v`，否则会删除数据卷。
升级前备份数据，更新源码后在原目录重新执行启动命令。

Sign in at <http://127.0.0.1:28256> as `3dhome` with your chosen password.
The named volume persists across rebuilds. Keep the same Compose project name and avoid
`down -v`. For remote access, use an HTTPS reverse proxy that preserves the public Host header.

### Docker CLI (alternative)

也可单独使用 Docker。先在当前终端安全设置 `APP_PASSWORD` 环境变量，再执行：

```sh
docker build -t 3dhome .
docker run -d --name 3dhome --restart unless-stopped --user node --init \
  -p 127.0.0.1:28256:28256 -e APP_PASSWORD -v 3dhome-data:/data 3dhome
```

The CLI and Compose examples use different volume names. Choose one; never run
multiple instances against the same database. Do not expose plain HTTP on the network.

## 连接与隐私 / Privacy

插件版由 Ingress 验证登录，服务端用 Supervisor 提供的身份访问 Core。该身份权限较高，
只向可信管理员开放。浏览器不会收到插件令牌。独立 Docker 或 Node.js 部署才需在设置中
填写浏览器可访问的 HA 地址和最小权限账户的长期令牌。
HTTPS 页面请使用 HTTPS 的 HA 地址。令牌会交给已授权的浏览器建立 WebSocket 连接；
只向可信用户开放。容器访问 AI 服务时，`localhost` 指容器自身。

The add-on keeps Supervisor credentials on the server. Restrict access to trusted admins.
Only standalone deployments send an HA token to the authorized browser. Use a dedicated,
least-privilege account. AI keys stay on the server. Treat the database, backups and
`.env` as private. Never commit them or share unredacted Compose output.

## License

Copyright (c) 2026 yuanxin32323 and contributors.

You may redistribute and modify DDDHome under the [GNU Affero General Public License,
version 3 only](LICENSE) (`AGPL-3.0-only`). DDDHome is provided without warranty.

If you modify DDDHome, your version must prominently offer all users who interact with it
remotely over a network free access to that version's Corresponding Source (section 13).
Third-party components retain [their own licenses](THIRD_PARTY_NOTICES.md).
