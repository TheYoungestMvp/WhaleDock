<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
  <img alt="WhaleDock — See where your follow-up lands." src="docs/assets/banner.svg" width="100%">
</picture>

**WhaleDock** 给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web 的原生输入框加上送达回执。任务跑到一半补一句话，就能看到它排进了哪个队列、等了多久，最后写进了哪一轮的哪一步。

[![WhaleDock 1.0.0](https://img.shields.io/badge/WhaleDock-1.0.0-235CFA)](CHANGELOG.md) [![DSH Web 0.3.0-rc.5](https://img.shields.io/badge/DSH_Web-0.3.0--rc.5-235CFA)](package.json)

[English](README.md) · [快速开始](#快速开始) · [使用指南](docs/guide.zh-CN.md) · [参与开发](CONTRIBUTING.md)

## 刚才那句话，赶上了吗？

你让 Agent 改写一段活动简介，想了想，又补了一句 **「先别改，先给我看提纲。」** 输入框上方多了一只漂流瓶。DSH 已接收这句话，把它排进了本轮下一步。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/ocean-dark.png">
  <img alt="WhaleDock 海面上有一只漂流瓶，状态栏显示「DSH 已接收 · 本轮下一步」，回执数为 1" src="docs/assets/ocean.png" width="100%">
</picture>

邮戳上写着 **第 1 轮，第 2 步**。打开黄信封就能看到，你在第 1 步发出的插话，赶上了第 2 步，随后 Agent 给出了正文。至于它有没有照办，还得读一读回复。

<details>
<summary>打开这次插话的送达回执</summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/receipt-dark.png">
  <img alt="黄信封显示插话在第 1 步入队，第 2 步写入，随后出现了可见正文" src="docs/assets/receipt.png" width="100%">
</picture>

</details>

DSH Web 实机截图，模型回复来自本机测试服务。

## 快速开始

在 **Windows** 上用 PowerShell 运行以下命令，需要 Git 和自带 npm 的 Node.js **24.23.0**。如果已在 Web 配置里登记过插件，请[更新原条目](docs/guide.zh-CN.md#升级与卸载)，避免重复加载。

```powershell
git clone https://github.com/TheYoungestMvp/WhaleDock.git
Set-Location WhaleDock
npm ci --omit=dev
npm start
```

启动命令会生成本地插件补丁，再通过 npx 启动 DSH Web `0.3.0-rc.5`。首次运行可能需要下载 DSH。打开终端打印的本地地址，选择工作区，在 DSH 里配好模型。

1. 新建会话，让 Agent 概括一份可以分享的文档。输入框旁会显示「DSH 已接收」。
2. 趁任务还在运行，输入「只列出各级标题」，按 **Ctrl+Enter** 插话。默认设置下，直接按 **Enter** 会排到下一轮。
3. 点「回执」或对应的漂流瓶。插话送达后，打开「黄信封」核对写入位置。

[从安装包加载或使用本机 DSH CLI](docs/guide.zh-CN.md#选择加载方式) · [跟着 Day15 教程做一次有等待时间的实验](docs/day15-whaledock.md)

## 趁 Agent 还在忙

- **看看时间花在哪儿。** 打开「计时」，区分调用启动、首个有效回音和首段正文。每次重试都有单独记录。
- **整理还没发出去的话。** 编辑或撤回纯文本，调整顺序，合并相邻的几条消息。原信有变化，先核对草稿再合并。
- **临时换方向。** 所有者可暂存符合条件的纯文本旧信，请求停止前台任务，再确认单独发送紧急稿，事后逐封恢复。[只点停止，旧信仍可能继续执行。](docs/guide.zh-CN.md#中途改变任务方向)
- **留一小片海，或把它收起来。** 等待时捡贝壳、喂鱼，也可以切到极简模式。两种模式都能看回执。

## 回执从哪里来

WhaleDock 挂在原生输入区的 `conversation.input.dock` 插槽，按消息标识把队列变化与会话记录对齐。若一条消息从队列消失，却找不到写入或撤回记录，就保留「待核实」状态，等宿主记录补齐。

[架构与测试](CONTRIBUTING.md) · [实机验收记录](docs/acceptance/README.md) · [更新日志](CHANGELOG.md) · [安全反馈](SECURITY.md)

[WhaleDock](https://github.com/TheYoungestMvp/WhaleDock) 是独立开发的插件。仓库目前未声明开源许可证。
