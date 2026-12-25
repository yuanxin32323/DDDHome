# DDDHome

**点一下户型图里的落地灯，客厅里那盏就亮了。**

DDDHome 是为 [Home Assistant](https://www.home-assistant.io/) 打造的 3D 户型编辑器和智能家居控制台。灯、窗帘、传感器，都放在它们真实所在的位置。记得设备在哪儿，就知道该点哪儿。

*Draw your floor plan, build a 3D model of your home, and control your Home Assistant devices right where you see them.*

[安装指南 / Installation](3dhome/README.addon.md) · [中文手册](3dhome/README.zh-CN.md) · [English manual](3dhome/README.md) · [第三方许可](THIRD_PARTY_NOTICES.md)

## 三个 D，一张能控制全屋的户型图

- **Draw · 画出户型**　从一面墙开始，画出门窗和房间。也可以用自选的视觉 AI 将户型图片或 PDF 转为可编辑的草稿，再校准尺寸。
- **Design · 布置空间**　在平面图上摆好家具和设备，切换到 3D 视角看效果。住在多层住宅里，还能把各层展开，一眼看完整个家。
- **Drive · 控制设备**　把模型与 Home Assistant 实体绑定。点客厅的灯调亮度，把卧室窗帘开到一半，或看一眼书房现在几度。

## 快速开始

应用源码、测试和 Docker 配置都在 [3dhome/](3dhome/README.md)。使用 Node.js 24 或更高版本，在仓库根目录运行：

```sh
cd 3dhome
npm ci
npm start
```

打开 <http://127.0.0.1:28256> 即可体验虚构示例，无需先连接 Home Assistant。
也可在 Home Assistant 应用商店添加 `https://github.com/yuanxin32323/DDDHome`，
或按[安装指南](3dhome/README.addon.md)使用 Docker Compose。

开发和提交前请参阅[测试说明](3dhome/docs/testing.md)与[公开文件检查](3dhome/docs/open-source-release.md)。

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
