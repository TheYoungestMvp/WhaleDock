# 工单 #3 · 旧消息暂存能力实测

DSH Web 0.3.0-rc.5 在 Workspace Write 权限下，原生停止与客户端重连保留了尚未领取的队列。停止已领取且尚未写入的消息时，`step/start` 前中断的批次按原标识退回，重连后仍在。`step/start` 后、写入前中断的批次没有退回，重连后也未恢复。长工具补测还确认手动发信会唤醒旧队列。这组环境采用 Q45 A 人工核对路径。[SPEC](https://github.com/TheYoungestMvp/WhaleDock/issues/1) · [工单 #3](https://github.com/TheYoungestMvp/WhaleDock/issues/3)

## 2026-12-26 · 实测环境

- 官方 npm 安装 `@deepseek-ai/dsh@0.3.0-rc.5`，Windows `10.0.26300`，Node `24.23.0`，Chrome `145.0.7632.160`。测试使用独立 DSH 配置和临时空白工作区。工单只测宿主能力，未加载 WhaleDock 插件。
- 宿主日志确认 `deepseek-official / deepseek-flash`，界面显示 `DeepSeek-V4.1-Flash`。两次实测分别在模型尝试报告 `TRANSPORT`（`DeepSeek Messages transport failed`）和 `SERVER` 后进入重试。本次终止的是这些真实的前台请求，首条消息要求运行的无副作用等待命令尚未开始。官方模型目录 `/models` 返回 HTTP 401 的记录只对应目录请求。
- 操作经过真实 DSH 原生 Web 界面。取证使用实际请求回执、界面重连结果和同一会话的持久日志。以下会话、消息、提交标识均为 SHA-256 前 12 位。

## 停止和重连记录

会话 `f319bb14c98e`。原生输入框发起第 1 轮第 1 步，日志序号 3 记录入队，序号 5 记录取出，序号 8 才记录用户消息实际写入。前台运行期间按两次 `Enter` 发出 Q1、Q2，再用 `Ctrl+Enter` 发出 S3。三次 `/api/session/prompt` 均返回 HTTP 200 和 `accepted: true`。

| 消息 | 消息标识 / 提交标识 | 停止前的入队证据 | 停止后及浏览器重连 |
| --- | --- | --- | --- |
| Q1 | `afe0cae00ac2` / `76c7215bd7b8` | 序号 16，`next-turn` 索引 0 | 仍在下一轮队列 |
| Q2 | `d73fc6a9cee9` / `493a639a41ee` | 序号 17，`next-turn` 索引 1 | 仍在下一轮队列 |
| S3 | `b0abc5aefdd3` / `1d0292912372` | 序号 18，`next-step` 索引 0 | 仍显示为挂起插话 |

1. 点击原生 `Stop generating`。`/api/session/cancel` 返回 HTTP 200 和 `accepted: true`，确认宿主受理了停止请求。
2. 界面显示 `Stopped` 和模型重试取消，原生停止入口消失。宿主随后可核对的结束证据为序号 21 的 `step/end` 和序号 22 的 `turn/end`（`aborted`）。三条旧消息均无领取移除、退回或 `user/message` 记录。
3. 断开浏览器连接，再联网和重新加载同一个会话。界面仍显示 `Stopped`、`2 queued messages` 和 S3，队列相关日志尾部仍截至上述停止记录。重连期间没有提交新消息。

## 重连后手动发信

另一真实会话 `85dd3dc8cbf5` 复现了同一停止路径。序号 16–18 入队，序号 22 确认第 1 轮终止。重连后展开原生队列，只查看 Q1、Q2 的原顺序与编辑、删除入口。S3 仍在挂起位置。随后从原生输入框提交一次 NEW，收到 HTTP 200 和 `accepted: true`。

| 消息 | 消息标识 / 提交标识 | 新信发出后的持久记录 |
| --- | --- | --- |
| S3 | `4915f28f3adf` / `18bd52565718` | 序号 25 领取，序号 28 写入第 2 轮第 1 步 |
| Q1 | `23678dc0b650` / `d1c6cb4f4690` | 序号 26 领取，序号 29 写入第 2 轮第 1 步 |
| Q2 | `aa51aa7faefe` / `635093dedebc` | 保留在下一轮队首 |
| NEW | `e26c704395d0` / `165ac0786362` | 序号 23 入下一轮队尾，仍排在 Q2 后 |

查看旧信写入后，从原生入口再次停止前台。序号 32 确认第 2 轮终止，Q2 和 NEW 均未领取或写入。该次运行的证据覆盖旧消息进入执行步骤，模型输出尚未确认。

## 2026-12-27 · 前台长工具补测

使用用户已配置好模型的本机 DSH Web。运行的 CLI 版本为 `0.3.0-rc.5`，浏览器中是本机宿主所有者会话，应用模式为 PTC，权限记录为 Workspace Write / Ask。会话日志记录适配器与模型为 `magpie-responses / codex/gpt-6.2-astra`，界面显示 `GPT-6.2 Astra · ChatGPT`。使用独立空目录，工具只执行前台 JavaScript 定时等待。其间未使用其他工具，也未读写验收目录中的文件。

1. 在空白会话 `e66982fbc658` 通过原生输入框发起 `WEX3LIVE-PTC`。第 1 轮第 1 步的 `assistant/message` 序号 18 和 `tool/call` 序号 19 确认模型已调用 `run_code`。界面显示前台代码仍在运行。
2. 连续使用原生「Queue message」发出 Q1、Q2，再用 Ctrl+Enter 发出插话 S3。展开原生队列，确认 Q1 排在 Q2 前，S3 显示为待送达插话。持久日志序号 20–22 分别记录三次受理入队。此时没有三条旧信的领取或写入记录，长工具仍在运行。
3. 点击原生「Stop generating」。点击后的首次观察仍显示运行和三条旧信。前台实际停止由 `tool/result` 序号 23 的 `ABORTED`、`step/end` 序号 24 与 `turn/end` 序号 25 的 `aborted` 确认。界面显示 `Stopped`，停止按钮消失。此次补测未单独采集停止 RPC 回执，独立的受理响应见前一轮实测。
4. 重新加载浏览器页面，让客户端断开并重建同一会话连接。重新打开队列后，Q1、Q2 仍按原顺序排队，S3 仍待处理，停止状态仍可见。此阶段没有再次提交。
5. 核对后从原生输入框只发送一次 NEW。它在序号 26 进入下一轮队尾。宿主随后先领取 S3 和 Q1，再处理 Q2，最后处理 NEW。第 2、3、4 轮均有对应的 `assistant/message`，并以 `completed` 结束。NEW 的同一提交标识只写入一次。

| 消息 | 消息标识 / 提交标识 | 入队 | 领取 | 实际写入 |
| --- | --- | --- | --- | --- |
| Q1 | `4894bf9b740e` / `42e0e55444da` | 20，`next-turn` 索引 0 | 29 | 32，第 2 轮第 1 步 |
| Q2 | `31d24f34168e` / `0998ae31b565` | 21，`next-turn` 索引 1 | 38 | 40，第 3 轮第 1 步 |
| S3 | `52e73f60fbcb` / `b08799b2412b` | 22，`next-step` 索引 0 | 28 | 31，第 2 轮第 1 步 |
| NEW | `e9cfc4d716a0` / `4ce11dbee195` | 26，`next-turn` 索引 2 | 45 | 47，第 4 轮第 1 步 |

### 领取后、写入前的停止竞争

在同一配置下用四个新会话从原生输入框发出独立消息，分别尝试在停止按钮出现时点击或使用双 Escape。三次确认中断均发生在写入之后。另一次双 Escape 未中断，该轮正常完成。表中的领取与写入分别以 `agent/inbox/spliced` 移除和相同标识的 `user/message` 核对。

| 会话指纹 | 模式 | 入队 / 领取 / 写入序号 | 轮次结束记录 |
| --- | --- | --- | --- |
| `139ee030af14` | Standard | 3 / 5 / 8 | 18，`aborted` |
| `9f7a8f418d23` | Standard | 3 / 5 / 8 | 19，`completed` |
| `17fa7f00e063` | PTC | 4 / 6 / 9 | 19，`aborted` |
| `bff420c8c177` | PTC | 4 / 6 / 9 | 19，`aborted` |

这四次原生操作未捕获领取与写入之间的窗口。下面在独立的真实 DSH 实例中延长了该窗口，再由原生输入框和停止按钮复测。[DSH 执行循环](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/core/agent-loop/README.md#turn-and-step-flow)

## 2026-12-27 · 领取后、写入前的停止和重连

在独立的官方 DSH Web `0.3.0-rc.5` 配置中运行，使用 Windows、Node `24.23.0`、Chrome `145.0.7632.160`、Standard、宿主所有者、Workspace Write / Ask。隔离配置通过 `--patch` 加载临时等待钩子。`agent/pre-step` 或 `agent/request` 进入指定轮次时，钩子等待最多 90 秒，并监听真实轮次的 `AbortSignal`。等待正常结束时沿用宿主的 `next()` 结果。钩子只延长等待，队列领取、停止、持久化和客户端重连均由宿主实现。界面选定 `DeepSeek-V4.1-Flash`，持久日志确认两组观察均在模型调用前结束。

### 步骤开始前

1. 会话 `1ef74f78ebe4` 从原生输入框发送 BASE。在 `agent/pre-step` 等待期间，按 Enter 发出两条下一轮消息 Q1、Q2，再按 Ctrl+Enter 发出本轮插话 S3。四次提交 RPC 均返回 HTTP 200 和 `accepted: true`。日志序号 5 记录 BASE 已被领取，序号 6–8 记录 Q1、Q2、S3 入队。
2. 点击原生停止。停止 RPC 返回 HTTP 200 和 `accepted: true`，宿主在序号 9 将 BASE 放回下一轮队首，随后在序号 10 记录 `turn/end` 为 `aborted`，原因为 `user`。浏览器离线、恢复后刷新，下一轮队列仍为 BASE、Q1、Q2。此时 S3 仍在 `next-step`。
3. 手动发送一次 NEW。它在序号 11 排入下一轮队尾并唤醒第 2 轮。序号 13、14 分别领取 S3、BASE，已领取批次停在 `agent/pre-step`。此时下一轮仍排着 Q1、Q2、NEW，本轮插话队列已空。
4. 再次点击原生停止。停止 RPC 返回 HTTP 200 和 `accepted: true`。序号 15 将 S3、BASE 按领取顺序一起放回 `next-turn` 的索引 0，序号 16 确认第 2 轮终止。两轮均没有 `step/start` 或对应的 `user/message` 写入。
5. 浏览器离线、恢复后刷新同一会话。原生队列仍依次显示 S3、BASE、Q1、Q2、NEW。重新读取持久记录后，两条退回消息的 `message.id`、`source.rpcId` 与原始入队时一致，每条只出现一次，重连没有新提交。

| 消息 | 消息标识 / 提交标识 | 原入队 | 第 2 轮领取 | 退回及位置 |
| --- | --- | --- | --- | --- |
| S3 | `8bc121e7720b` / `cd89b4692d93` | 8，`next-step` 索引 0 | 13 | 15，`next-turn` 索引 0 |
| BASE | `e9b04908775b` / `422066174959` | 3，`next-turn` 索引 0 | 14 | 15，`next-turn` 索引 1 |

### 步骤开始后、写入前

1. 在独立会话 `eeed59d04540` 重复首轮操作。BASE 第一次在序号 5 被领取，停止后于序号 9 按原标识退回，序号 10 确认前台终止。重连后 BASE、Q1、Q2 仍在下一轮队列，S3 仍待插话。
2. 手动发送一次 NEW，它在序号 11 加入下一轮队尾。第 2 轮在序号 13、14 领取 S3、BASE，并在序号 15 记录 `step/start`。等待钩子此时位于原生 `agent/request`，持久日志尚无对应的 `user/message`。
3. 点击原生停止。RPC 返回 HTTP 200 和 `accepted: true`。序号 16 的 `step/end` 和序号 17 的 `turn/end`（`aborted`，`user`）确认结束。S3、BASE 的退回记录和用户消息写入记录均为零。
4. 浏览器离线、恢复后刷新。原生队列只显示 Q1、Q2、NEW，原有顺序和标识均保留。S3、BASE 在两个队列和用户消息写入记录中均无匹配项，重连没有新提交。

| 消息 | 消息标识 / 提交标识 | 原入队 | 第 2 轮领取 | 停止、重连后 |
| --- | --- | --- | --- | --- |
| S3 | `474b0269dfd6` / `8c663d6ccc98` | 8，`next-step` 索引 0 | 13 | 无对应队列项或用户消息 |
| BASE | `6d9d7e736a37` / `f6c74fcb87cd` | 3，`next-turn` 索引 0 | 14 | 无对应队列项或用户消息 |

## 能力判断

- 原生 Stop 保留队列，下一次发送允许旧消息继续进入执行步骤。上游同版本的 Stop 使用 `keepInbox: true`，公开队列变更是单条 `edit`、`remove` 和 `steer`。本次可验证的原生操作没有提供冻结两条队列、保留次序并等待手动恢复的能力证据。[DSH 会话命令](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/api/session-controller/src/commands.ts#L453-L549)
- 这组环境使用 Q45 A 时，先保留紧急稿，请求停止并让用户核对原队列。提示「旧消息仍可能继续执行」。只在用户明确确认后提交新信，停止和新信的状态分别依据实际记录更新。
- 步骤开始前，已领取批次按原标识退回下一轮队首，且保留到重连后。步骤开始后，消息仍可能因停止未写入，同时不在队列里。WhaleDock 应在找到相同标识的实际写入记录后确认送达，在找到退回记录后恢复等待。该步骤分界与同版本宿主的收件箱投影相符。[DSH 收件箱实现](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/core/agent-loop/src/inbox.ts#L956-L1109)
- 自动隔离并手动恢复、其他 DSH 版本及非所有者权限仍待验证。当前没有通过 T10 的能力证据。T11 的插件端紧急稿、显式确认与重发去重由 V0.3 集成后验收。
