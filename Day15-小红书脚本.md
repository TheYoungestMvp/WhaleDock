# Day 15｜我说了「先别改」，AI 什么时候收到？

**系列副标题**　DeepSeek Harness 深度拆解 · Plugin Development · WhaleDock

**一句话主线**　两句相隔 8 秒的插话，为什么会在同一刻进入下一步？把前 14 期分析过的会话事件，变成用户一眼能看懂的插件。

[离线演示](Day15-WhaleDock.html)　·　[需求和竞品](Day15-选题调研.md)　·　[查重记录](Day15-查重记录.md)

## 7 页图文分镜

| 页 | 画面 | 建议上屏文案 |
|---|---|---|
| 1 | [用第 10 秒的画面做封面](Day15-演示图/01-仍在等待.png)，保留两句话和时间轴 | **我说了「先别改」，AI 什么时候收到？** |
| 2 | 左边一句「先换个方向」，右边一句「卡住了？」。两个箭头指向同一时间戳。页脚标“根据 DSH 官方讨论 #9033 改写，旧版单次案例” | 用户第一次改口等了 **467.1 秒**。后来又催了一次，等了 **96 秒**。两条消息竟在同一毫秒写入了会话。 |
| 3 | [一起进入](Day15-演示图/02-一起进入.png)。从这页开始统一标“模拟数据”，与上一页历史案例分开 | 把过程缩成 14 秒。第 2 秒改口，第 10 秒又催。第 14 秒，两句一起进了第 7 步。 |
| 4 | 改用[分开进入](Day15-演示图/03-分开进入.png)。圈出第一条横线的终点 | 让工具早点返回。还是那两句话，这次你问“收到没”之前，第一句已经进了第 7 步。光看气泡，猜不出区别。 |
| 5 | 三行事件卡，各留一个技术名。底部画一条箭头指向输入框上方的细条 | **写这个插件，先找 3 个事件。** `agent/inbox/spliced` 找到插话入队的时刻。用 `step/start` 找轮次和步骤。再用 `user/message` 确认是哪句话进来了。 |
| 6 | 左边画会话事件，右边画两条横线，中间只放一条公式 | **同一条消息，做一次减法。** 进入步骤的时间减去入队的时间。工具记录叠在这段区间上，最后把横线挂到 `conversation.input.dock`。整个过程不用再问模型。 |
| 7 | [记录缺失](Day15-演示图/04-记录缺失.png)，突出橙色“未确认” | **找不到记录，就留个问号。** 写进步骤也不能证明 AI 照做了。你上次说“等一下”之后，等了、又发了一遍，还是直接按了停止？ |

第二页参考 [#9033 原帖](https://github.com/deepseek-ai/deepseek-harness/discussions/9033)。用户原始场景是等待命令返回，两句对白为改写。第 3 至 7 页使用另构的写稿场景。两段时间不能混用。

## 口播版 · 约 60 秒

**0–10 秒**　我让 AI 帮忙改稿，突然想起来，先别改，先把提纲给我。它没理我。我又发了一句，收到没？你猜这两句话，哪句先被处理？

**10–23 秒**　前 14 天，我们拆完了 DeepSeek Harness 的架构。今天，拿里面的会话日志做一个小插件。它叫 WhaleDock，名字就来自输入框上方的 conversation.input.dock。看这个模拟例子，第一句等了 12 秒，第二句只等了 4 秒，两条线却停在同一个地方。

**23–43 秒**　因为你发消息的时候，AI 可能还在等上一步的工具结果。写插件时，我先记下插话排进去的时间，再用同一个消息编号，找到它被写进哪一步。两边时间一减，就知道这次等了多久。再把工具记录摆在旁边，整个过程就看清楚了。

**43–60 秒**　如果第一句早就进了第 7 步，第二句才进第 8 步，那就得回头看它到底有没有照做。还有一种情况，日志没记全，这时候我宁可让插件说“未确认”。你遇到这种情况，最想看到进度，还是最想让它马上停下？

## 笔记正文草稿

今天给 DeepSeek Harness 设计了一个小插件，专门回答一个我在改稿时很想知道的问题。

我说「先别改，先给我看提纲」，它什么时候才收到这句话？

在 DSH 社区翻到一个旧版案例。有人改了一次方向，又催了一次，前后两条消息分别等了 467.1 秒和 96 秒，最后在同一毫秒写进了会话。

于是我给 WhaleDock 做了一个 14 秒的交互原型，回放两次插话。

第 2 秒，我改口。第 10 秒，我又催了一句。两条横线一起停在第 14 秒，原来我催它的时候，第一句还在等。

把工具返回的时刻提前，再看一次。这回第一句已经进了第 7 步，第二句才进第 8 步。

做这个插件，刚好能用上前面拆过的三个东西。会话事件告诉我们时间，Agent 的步骤告诉我们先后，界面插槽负责把这两条线放回输入框旁边。

这里的“收到”只代表 DSH 把消息写进了执行步骤。AI 有没有照做，还得看接下来发生了什么。需要紧急停下时，请直接用停止按钮。

你上一次中途纠正 AI，它当时在做什么？你最后又发了一遍，还是按了停止？

#DeepSeek #DeepSeekHarness #插件开发 #AI编程 #AI工具

发布时可把来源放在置顶评论。历史案例来自 [DSH #9033](https://github.com/deepseek-ai/deepseek-harness/discussions/9033)，状态诉求见 [#6188](https://github.com/deepseek-ai/deepseek-harness/discussions/6188)。图中 14 秒为模拟，真实耗时取决于版本和任务。现阶段演示为交互原型。

---

## 开发讲解备忘

**首版只做当前会话。** 不新增输入框，不修改提示词，不重发，不抢占，不自动保存对话内容。只展示最近几条原生插话的进度。工具名和时间可展开，默认不展示工具参数、文件路径和用户原话。演示素材用虚构文本。

### 第一步 · 找到一个能放时间线的地方

先看[官方第一插件教程](https://deepseek-harness.github.io/deepseek-harness/develop/basic/index.html)理解 `apply(ctx)` 和服务注入，再看 [Web 客户端插槽](https://deepseek-harness.github.io/deepseek-harness/en/reference/subsystems/slots)。以 0.3.0-rc.5 为例，[类型定义](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/client/ui-conversation/src/client/contract/slots.ts#L309)将 `conversation.input.dock` 声明为会话范围的列表插槽。

先挂一行静态文字验证加载和卸载，再接真实数据。不要把入口放在 `conversation.chat.user-actions`，这一版的 [UI Chat 文档](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/client/ui-chat/README.zh.md)明确说明 steering 消息不渲染该操作行。

### 第二步 · 用会话数据找起点和终点

从当前会话的 [binding](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/api/session-controller/src/client/sessions/service.ts#L574) 取得 [eventSource](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/api/session-controller/src/client/contract/events.ts#L109-L142)。读快照并订阅更新，切换会话或卸载组件时取消订阅。只处理有序的持久事件，过滤流式临时片段。

| 看到什么 | 能够确认什么 |
|---|---|
| [agent/inbox/spliced](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/core/agent/src/types.ts#L104-L116) 的 `target` 为 `next-step`，新增条目的 `source.kind` 为 `user` | 这条用户消息已排入下一步。排入下一轮的 `next-turn` 另算 |
| 按原队列位置移除，明确带有 `outcome: canceled` | 在能准确还原对应消息时标记已取消。只看见消失，先标未确认。领取到写入之间还可能变化 |
| [step/start 与 user/message](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/core/session/src/types.ts#L300-L310) | 当前轮次和步骤内找到同一消息后，记录进入时间。同一轮次且步骤相同才标为一起进入 |
| [tool/call 与 tool/result](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/core/session/src/types.ts#L356-L385) | 按调用标识对应，区分插话之前已有的工具记录和等待期间新出现的记录。时间重叠无法单独证明因果或文件落盘 |

**可放上屏的核心逻辑**　下面是教学伪代码，假设同一会话内已按 `seq` 排序、排除取消和退回，并完成缺失记录检查。需要先把多条插话按稳定身份匹配，不能比较正文。

```js
// 按 sessionId 和消息标识匹配，保留完整步骤的轮次和步号
const waitMs = written.time - queued.time
const sameStep = a.turn === b.turn && a.step === b.step
```

[Session Controller](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/api/session-controller/README.zh.md#L64) 说明客户端请求标识可通过 `source.rpcId` 关联。优先使用同一会话内的稳定消息 ID，原生提交也可核对唯一的 `rpcId`。不要用文本相同或时间相近来猜配对。遇到多义匹配或缺少步骤边界，降级为“未确认”。

### 第三步 · 别把记录画成承诺

- 回放按事件的 `seq` 排序。两端都用同一宿主的 [event.time 毫秒值](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/core/session/src/types.ts#L498-L504)。实时计时若只掌握本地观察起点，标“本页已等待约 X 秒”。不把两台机器的时钟直接相减。
- 收件箱的删除记录只有位置和数量。要依据 `start`、`removedCount`、`inserted` 维护有序队列，处理取消与退回。若历史窗口从中间开始或重连缺帧，不知道哪条被移除就不猜。详见[官方 Agent Loop](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/core/agent-loop/README.zh.md#L48)。
- 部分失败路径也会补写工具记录。遇到 `ABORTED_BEFORE_DISPATCH`、`TOOL_NOT_STARTED`、`TOOL_OUTCOME_UNKNOWN` 时分别提示未派发、未开始或结果未知。详见[失败恢复说明](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/core/agent-loop/README.zh.md#L121)。
- 持久消息确认进入了步骤。后续构造模型请求、网络返回、模型是否遵循要求是不同环节。界面文案用“已进入第 7 步”，避免写“AI 已理解”。

### 录制前的验收题

| 测试输入 | 期望画面 |
|---|---|
| 第 2、10 秒入队，第 14 秒同轮第 7 步写入 | 两条分别等 12 秒和 4 秒，标为一起进入 |
| 同样的输入，第 6、14 秒分别进第 7、8 步 | 各等 4 秒，两次分开 |
| 两条正文都叫“收到没”，标识不同 | 每条只匹配自己的事件 |
| 插话后来被取消，或被领取后退回队列 | 前者显示已取消，后者不打成功标志 |
| 只有入队和移除，看不到对应持久消息 | 显示未确认。不能推断模型已收到，也不自动重发 |
| 会话 A 切到 B，或者插件被热卸载 | 不再展示 A 的数据，旧订阅和计时器被清理 |

**录制方式**　先用离线原型选“一起进入”，从头播放，在第二句出现时停住。讲解后点“看结果”，再切“分开进入”和“记录缺失”。页面可以直接导出当前帧。若要录真实 DSH，请在临时工作区用无副作用的等待任务复测，按实际日志调整数字。离线版只模拟上述三组画面，尚未使用真实插件包完成联调。
