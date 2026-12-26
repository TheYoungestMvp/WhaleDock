# 工单 #3 · 旧消息暂存能力实测

2026-12-26 实测。在 DSH Web 0.3.0-rc.5、浏览器宿主所有者（owner）、普通 Standard 会话和 Workspace Write 权限下，原生停止保留两条下一轮消息和一条本轮插话。断线重连后，在原生输入框发送新消息会唤醒旧队列。这组环境采用 Q45 A 人工核对路径，自动暂存保持未验证。长工具场景仍待复测。[SPEC](https://github.com/TheYoungestMvp/DSH_Plugin/issues/1) · [工单 #3](https://github.com/TheYoungestMvp/DSH_Plugin/issues/3)

## 实测环境

- 官方 npm 安装 `@deepseek-ai/dsh@0.3.0-rc.5`，Windows `10.0.26300`，Node `24.23.0`，Chrome `145.0.7632.160`。测试使用独立 DSH 配置和临时空白工作区。工单只测宿主能力，未加载小鲸快递插件。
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

## 能力判断

- 原生 Stop 保留队列，下一次发送允许旧消息继续进入执行步骤。上游同版本的 Stop 使用 `keepInbox: true`，公开队列变更是单条 `edit`、`remove` 和 `steer`。本次可验证的原生操作没有提供冻结两条队列、保留次序并等待手动恢复的能力证据。[DSH 会话命令](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/api/session-controller/src/commands.ts#L453-L549)
- 这组环境使用 Q45 A 时，先保留紧急稿，请求停止并让用户核对原队列。提示「旧消息仍可能继续执行」。只在用户明确确认后提交新信，停止和新信的状态分别依据实际记录更新。
- 待验证的项目包括无副作用长工具正在执行时的停止与重连、已领取但尚未写入时的原标识退回、可靠隔离和手动恢复、其他 DSH 版本及非所有者权限。T10 未通过验证；T11 的插件端紧急稿、显式确认与重发去重由 V0.3 集成后验收。
