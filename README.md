<h1 align="center">
  <img src="assets/readme/dddhome.svg" width="286" alt="DDDHome">
</h1>

<p align="center">
  <img src="assets/readme/draw-design-drive.svg" width="258" alt="Home Assistant · Draw · Design · Drive">
</p>

<p align="center">
  <strong>点一下户型图里的落地灯，客厅里那盏就亮了。</strong><br>
  在平面图上画户型，在 3D 里摆家具，把 Home Assistant 设备放回它们所在的房间。
</p>

<p align="center">
  <a href="#功能一览">功能一览</a> ·
  <a href="#ai-安装">AI 安装</a> ·
  <a href="#一键添加到-home-assistant">Home Assistant</a> ·
  <a href="#docker-安装">Docker</a> ·
  <a href="3dhome/README.zh-CN.md">中文手册</a> ·
  <a href="3dhome/README.md">English</a>
</p>

<p align="center">
  <img src="assets/readme/platforms.svg" alt="Home Assistant App · Docker Compose · Node.js 24+ · AGPL-3.0-only">
</p>

[![DDDHome 全屋中控：左侧按房间查看设备，右侧在立体户型中查看灯光和设备位置](assets/readme/overview.webp)](assets/readme/overview.webp)

## 功能一览

这是 DDDHome 自带的「南风里」示例户型。你可以先用 **46 个模拟设备** 体验全屋中控，不用接入真实家庭。点击截图可看大图。

| 平面绘制 | 3D 布置 |
| :--- | :--- |
| [![平面编辑器中的墙体、门窗与房间分区](assets/readme/floor-plan.webp)](assets/readme/floor-plan.webp) | [![在 3D 编辑器中从家具库挑选沙发](assets/readme/editor.webp)](assets/readme/editor.webp) |
| 画墙、装门窗、划分房间。已有户型图？可以用 [AI 建模](3dhome/docs/ai-modeling.md)把图片或 PDF 转成草稿，再校准尺寸。 | 把沙发拖进客厅，旋转视角看摆放效果。随时切回平面调整位置，也能展开多个楼层查看全屋。 |
| **设备控制** | **场景联动** |
| [![沙发筒灯的亮度为 58%，色温为 3000 K](assets/readme/lighting.webp)](assets/readme/lighting.webp) | [![选择欢聚晚餐场景，查看全屋灯光变化](assets/readme/scenes.webp)](assets/readme/scenes.webp) |
| 点灯调亮度和色温，点窗帘调开合。长轨道灯还可以用多个灯具模型绑定同一个 HA 实体，同步亮灭。 | 把 HA 场景或脚本放到对应房间。先在示例中点一下「欢聚晚餐」，看看客厅和餐厅的灯光如何变化。 |

## 安装方式

### AI 安装

把下面整段复制给能操作浏览器或终端的 AI。也可以[查看完整提示词](3dhome/docs/ai-install.md)，或直接复制 [AI 安装链接](https://raw.githubusercontent.com/yuanxin32323/DDDHome/main/3dhome/docs/ai-install.md)。

```text
请阅读下面的指南，检查我的环境和已有的 Home Assistant，帮我安装并验证 DDDHome。
操作前请确认目标主机和方案，登录时请让我在安全界面输入凭据。
https://raw.githubusercontent.com/yuanxin32323/DDDHome/main/3dhome/docs/ai-install.md
```

AI 会先确认 HA 在本机、NAS 还是虚拟机上。如果还没安装 HA，它会询问你想用 HAOS 还是 Docker。**不要把密码、私钥或长期令牌发到聊天里。**

### 一键添加到 Home Assistant

适用于带 Supervisor 的 Home Assistant OS（amd64 / aarch64）。使用 Home Assistant Container 的用户请看 [Docker 安装](#docker-安装)。

[![添加 DDDHome 仓库到 Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fyuanxin32323%2FDDDHome)

1. 点击上方按钮，在自己的 HA 中确认添加仓库。若未跳转，打开 **设置 → 应用（旧称「加载项」）→ 安装应用 → ⋮ → 仓库**，添加 `https://github.com/yuanxin32323/DDDHome`。
2. 搜索 **DDDHome**，依次点击 **安装 → 启动 → 打开 Web UI**。首次安装需要联网构建镜像。
3. 应用通过 Ingress 自动连接当前 HA，无需另填地址或令牌。

### Docker 安装

适用于已安装 Git 和 Docker Compose 的电脑或 NAS。以下是首次安装命令（Linux / macOS 终端）：

```sh
git clone https://github.com/yuanxin32323/DDDHome.git
cd DDDHome/3dhome
umask 077
cp -n .env.example .env
```

用本地编辑器打开 `.env`，为 `APP_PASSWORD` 填写一个独立强密码，保存后启动：

```sh
docker compose up -d --build
docker compose ps
```

- **本机访问**：打开 <http://127.0.0.1:28256>，用户名 `3dhome`，密码为刚设置的值。
- **NAS 或远程主机**：默认仅监听宿主机回环地址。在自己的电脑执行 `ssh -N -L 38256:127.0.0.1:28256 用户名@主机地址`，保持终端打开，再访问 <http://127.0.0.1:38256>。
- **连接 HA**：在 DDDHome 设置中填写浏览器能访问的 HA 地址和最小权限账号的长期令牌。仅体验示例可跳过。
- **保留数据**：布局保存在挂载到 `/data` 的命名卷中。升级前先备份，保留原目录和卷，勿执行 `docker compose down -v`。

更多安装方式、升级和安全说明见[部署手册](3dhome/README.addon.md)。

<details>
<summary>本地开发 · Node.js 24+</summary>

在仓库根目录运行：

```sh
cd 3dhome
npm ci
npm start
```

打开 <http://127.0.0.1:28256> 体验示例。另见[测试说明](3dhome/docs/testing.md)、[公开文件检查](3dhome/docs/open-source-release.md)与[第三方许可](THIRD_PARTY_NOTICES.md)。

</details>

## 关注发布

想在新版本上线时收到提醒？点击仓库顶部的 **Watch → Custom → Releases**，订阅版本发布通知。

## 🚫 Claude AI 使用限制声明

本项目明确反对 Anthropic 及其关联公司将本项目用于 Claude 系列人工智能模型的开发与改进。

我们明确请求：

- 请勿将本项目的源代码、文档及相关资源用于 Claude 系列模型的训练、微调或评估。
- 请勿通过 Claude、Claude Code 或其他基于 Claude 的工具分析、处理或修改本项目的源代码。

**贡献规则：** 本官方仓库不接受由 Claude 系列模型生成或改写的代码贡献。

本声明代表项目维护者的明确立场，不构成对 AGPL-3.0-only 许可证所授予权利的额外限制。

## 🚫 Claude AI Usage Policy

The maintainers of DDDHome explicitly oppose the use of this project by Anthropic and its affiliates to develop or improve Claude models.

We expressly request that you:

- Do not use this project's source code, documentation, or related resources to train, fine-tune, or evaluate Claude models.
- Do not use Claude, Claude Code, or other Claude-powered tools to analyze, process, or modify this project's source code.

**Contribution policy:** The official repository does not accept code contributions generated or rewritten using Claude models.

This statement reflects the maintainers' position and does not impose additional restrictions on the rights granted under AGPL-3.0-only.

## 开源许可 · License

DDDHome 采用 [GNU Affero General Public License v3.0](LICENSE)（仅限第 3 版，`AGPL-3.0-only`）。

Copyright © 2026 yuanxin32323 and contributors.
