# WhaleDock 实机验收记录

这些记录来自 Windows 上的 DSH Web `0.3.0-rc.5`。每份报告只涵盖当时的代码、会话权限和模型配置。多数测试使用 `0.1.0`，旧信暂存测试使用 `1.0.0-rc.2`。更名前的包名、存储标识与校验值按实测保留。当前版本的使用方式见[中文指南](../guide.zh-CN.md)。

## 当前版本的回执截图

WhaleDock `1.0.0` 在 Windows、Node.js `24.23.0`、DSH Web `0.3.0-rc.5` 与 Chrome 下分别用浅色和深色运行。每次使用独立的临时 DSH 配置和本机环回模型。模型按脚本延迟回复，队列、步骤和回执来自实际 DSH 会话。图中的耗时只用于核对这两次投递。

1. 在原生输入框发送改写社区种子交换日简介的请求。运行中用 Ctrl+Enter 补一句「先别改，先给我看提纲。」
2. 状态行显示「DSH 已接收 · 本轮下一步」，海面出现漂流瓶。打开瓶中信件，等待实际送达，再展开「黄信封」。
3. 两次都在第 1 轮第 1 步排队，第 2 步写入，随后出现可见正文。对照浅色的[排队](../assets/ocean.png)与[送达](../assets/receipt.png)，或深色的[排队](../assets/ocean-dark.png)与[送达](../assets/receipt-dark.png)。

## 历史实录与工单

在[第二次实录](../day15-evidence/day15-reproduction.webm)中，约 00:10 提交「先别改，先给我看提纲」，约 00:31 打开黄信封。对照 [#27 会话记录](acceptance-issue-27.md)与[脱敏事件](../day15-evidence/sessions.json)，可以看出 DSH 何时接收了插话，又在哪一步写入。按 [Day15 教程](../day15-whaledock.md)可重做这个实验。

## 按功能查找

| 场景 | 实测工单 |
| --- | --- |
| 首次提交 | [#2 受理](acceptance-issue-2.md) · [#4 回音与正文计时](acceptance-issue-4.md) · [#5 异常与重试](acceptance-issue-5.md) · [#6 双主题](acceptance-issue-6.md) |
| 送达回执 | [#7 多条待发](acceptance-issue-7.md) · [#8 同批邮戳](acceptance-issue-8.md) · [#9 退回与重连](acceptance-issue-9.md) · [#10 黄信封](acceptance-issue-10.md) · [#11 漂流瓶](acceptance-issue-11.md) |
| 队列整理 | [#12 编辑、撤回与排序](acceptance-issue-12.md) · [#13 合并与冲突](acceptance-issue-13.md) |
| 紧急投递 | [#3 原生停止](acceptance-issue-3.md) · [#14 人工确认](acceptance-issue-14.md) · [#16 暂存与逐封恢复](acceptance-issue-16.md) |
| 海洋面板 | [#17 缩放与收起](acceptance-issue-17.md) · [#18 极简与休眠](acceptance-issue-18.md) · [#19 投喂](acceptance-issue-19.md) · [#20 气泡与小鲸](acceptance-issue-20.md) |
| 图鉴与成长 | [#21 跨会话收藏](acceptance-issue-21.md) · [#22 成就与装饰](acceptance-issue-22.md) · [#23 浅海鱼群](acceptance-issue-23.md) · [#24 海龟与水母](acceptance-issue-24.md) · [#25 稀有生物](acceptance-issue-25.md) · [#26 存档](acceptance-issue-26.md) |

另存的 [Day15 离线演示](../archive/day15/Day15-WhaleDock.html)和[六套视觉原型](../archive/day15/Day15-风格实样/index.html)使用模拟数据，可下载后在浏览器打开。原型的设计背景见[选题调研](../archive/day15/Day15-选题调研.md)。
