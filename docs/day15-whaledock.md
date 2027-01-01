# Day15 · WhaleDock，在 DeepSeek Harness 的输入框边养一头鲸鱼

上一期读到了 DSH 原生输入区的插槽 `conversation.input.dock`。这次，我让一头小鲸停靠在这里，给中途插入的消息送回执。这个插件叫 WhaleDock。

我让 DeepSeek Harness（DSH）先用工具读一篇示例文稿。工具运行时，我在原生输入框补了一句「先别改，先给我看提纲」。要弄清这句话有没有赶上当前任务，我需要看三处证据。漂流瓶告诉我 DSH 把它排去了哪里，邮戳定位它真正写入的步骤，黄信封把这一步前后的工具和正文接起来。

可以从下面的步骤开始跟做。附录保留 T18 的实机证据、运行环境和验证范围。 [T18 实机核对记录](acceptance/acceptance-issue-27.md) · [工单 #27](https://github.com/TheYoungestMvp/WhaleDock/issues/27) · [父规格](https://github.com/TheYoungestMvp/WhaleDock/issues/1)

## 先把插件装到 DSH Web

需要 Git、PowerShell 7、Node.js 24，以及可正常输出正文和发起工具调用的 DSH 模型配置。先确认 DSH 是官方 npm 版 `0.3.0-rc.5`。以下命令可以核对或临时运行这个宿主版本。

```powershell
npm exec --yes --package='@deepseek-ai/dsh@0.3.0-rc.5' -- dsh --version
```

只体验当前版本，可按[快速开始](../README.zh-CN.md#快速开始)运行 `npm start`，再跳到下方的示例文稿。以下手动补丁也适用于阶段索引里的「黄信封」。预先给 DSH 配好你有权使用的模型服务，录屏前关闭配置窗口。若当前 Web 配置已经加载插件，按 [升级与卸载](guide.zh-CN.md#升级与卸载) 更新原条目，跳过下面的命令行补丁。

从源码运行时，先在仓库根目录执行 `npm ci`。如需验证安装包，在该目录运行 `npm pack`，将生成的 `.tgz` 解压到独立目录，再进入解出的 `package` 目录，按该版本的 README 安装依赖。当前版本的安装包为 `whaledock-1.0.0.tgz`，解包后执行 `npm ci --omit=dev`。

在源码或解包目录执行下面的命令。每次切换节点后重新生成补丁。补丁从该节点的 `package.json` 读取插件标识，指向同一目录下的 `src/host.js`。

```powershell
$whaleDockId = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).name
$whaleDockHost = (Resolve-Path -LiteralPath 'src/host.js').Path.Replace('\', '/')
$whaleDockName = ConvertTo-Json -InputObject $whaleDockHost -Compress
$whaleDockPatch = Join-Path ([System.IO.Path]::GetTempPath()) 'whaledock-day15.patch.yml'
@('- insert:', "    - id: $whaleDockId", "      name: $whaleDockName") |
    Set-Content -LiteralPath $whaleDockPatch -Encoding utf8NoBOM
```

新建一个公开演示目录，里面只放下面的 `sample.md`。启动 DSH 并打开终端打印的本地地址。在空白会话的工作区菜单中选择或添加这个目录，确认它是当前会话的工作区。DSH 的「Default workspace」可能指向宿主另外创建的目录。已安装 DSH 的读者也可直接运行 `dsh --profile web --patch $whaleDockPatch`。

```markdown
# 社区种子交换日

居民带来适合阳台种植的种子，按品种登记后交换。
志愿者示范播种，并给每位参加者一张养护卡。
活动结束后把剩余种子送到社区图书角，方便邻居继续领取。
```

```powershell
npm exec --yes --package='@deepseek-ai/dsh@0.3.0-rc.5' -- dsh --profile web --patch $whaleDockPatch
```

## 从原生输入到打开黄信封

1. 新建空白会话。用原生输入框发送下面的只读任务，观察 WhaleDock 状态行从本地提交更新为「DSH 已接收」。需要核对首发模型回音和首段正文时，展开「本次计时」。
2. 等 DSH 显示已开始执行 PowerShell 工具，再在原生输入框输入「先别改，先给我看提纲」，按 **Ctrl+Enter** 让它进入本轮下一步。可以先把光标放在输入框里。在默认设置下，运行中按 **Enter** 发送则进入普通下一轮队列。若修改过快捷键，请以 DSH 发送菜单为准。
3. 展开「消息追踪与送达回执」，或点对应漂流瓶。在等待的信件里找到原文和「本轮下一步」，记下宿主受理入队。如果查看时邮戳已经盖好，则用队列目标、轮次和步骤定位「已送达插话」，再到高级证据核对原文。抄下真实轮次、步骤和等待时间。
4. 在这封已送达的插话下点「黄信封」。先看三段默认回执，再主动打开「高级证据」，核对入队和实际写入的事件序号与时间，以及该步可见的插话片段。记录「该步随后」实际显示的第一个可见动作。如果界面还在等待该步动作，可等该步结束后重新核对。

用以下文案发起只读任务。

> 请先用一个前台 PowerShell 工具调用运行 `Start-Sleep -Seconds 20; Get-Content -LiteralPath sample.md`，用返回内容了解这篇文稿。然后给出开头的改写建议。全程只读，保留 sample.md 原样。

等会话显示工具已开始再插话。PowerShell 等待留出手动输入的时间，入队时刻、送达轮次和步骤以实际回执为准。若工具未开始、已经结束或需要审批，处理提示后开一个新会话重试。

## 入口挂在输入框旁边

WhaleDock 以 Cordis 插件接入 DSH。`package.json` 的 `exports` 提供宿主和客户端模块，`dsh.client.inject` 声明 Web 客户端所需的组件。`cordis.patch.yml` 是按包名加载时的包级补丁。上面的本地补丁把装载入口换成当前工作树的 `src/host.js`。 [包声明](../package.json) · [包级补丁](../cordis.patch.yml)

客户端 `apply(ctx)` 向 `conversation.input.dock` 注册 WhaleDock 面板。`ctx.sessions.binding(sessionId)` 给面板提供当前会话绑定，`ctx.conversation.input.for(binding.ctx).state` 传入同一会话的原生输入状态。空白会话首次发送后，`observeReceipts` 继续依据原提交记录跟到正式会话。输入、快捷键、附件和停止都沿用宿主的原生入口。 [客户端注册与会话绑定](../src/client.js)

`observeReceipts` 追踪本页原生提交和该次模型调用。`observeLetters` 订阅这一会话的收件箱投影、有序事件和连接状态。会话绑定释放时，面板取消订阅与在途读取。重新进入会话后，插件用持久记录和对齐到同一序列的队列投影核对尚待投递的原信，必要时保留当前会话先前已确认的回执。宿主 `src/host.js` 里的 `/whaledock` RPC 另行处理用户主动选择的队列操作，并检查所有者权限。日常首发和 Ctrl+Enter 仍由 DSH 原生输入发出。 [会话订阅](../src/client.js) · [队列 RPC](../src/host.js)

## 从事件给插话定位

同一句话可以被发两次。要找到这一次「先别改，先给我看提纲」，先锁定会话，再用宿主生成的稳定消息 ID 追踪队列项，核对 `source.rpcId` 和本次原生提交的关系。`foldInbox` 按宿主事件顺序累计下列事实。 [投递与对账的实现](../src/client.js)

| 画面能说什么 | 以哪条证据为准 |
| --- | --- |
| 正在提交 | 原生输入报告这一次提交已经开始。 |
| DSH 已接收、目标为本轮下一步 | 匹配的受理回显或收件箱记录确认受理。`agent/inbox/spliced` 插入 `next-step` 时定位本轮下一步，`next-turn` 对应下一轮队列。同一次宿主入队事件可同时证明受理和排队。 |
| 已领取，等待写入 | 有可关联的领取或出队证据。已领取的原条停止提供编辑。只有投影里少了一条时，状态待核实。 |
| 已送达第几轮第几步 | 宿主持久记录内的追加 `user/message` 与该消息对应，而且位于可确认的 `step/start` 之后。此时 `groupLetters` 按一轮中的一个步骤归组，`renderLetter` 对每封信各显示一枚邮戳。 |

等待时长取同一宿主时钟上的 `写入 event.time − 首次确认入队 event.time`。同一步的多封信逐封计算，明确退回时保留各自最初起点。起点缺失时，界面可能给出本页可观察的约数或「等待时间未知」。录屏计时用于定位画面片段，宿主时间用于计算投递耗时。

## 邮戳之后还要看什么

「已送达」说明 DSH 将这条用户消息放入了明确的一步。模型调用启动、该次调用首个有效输出、首段正文各有自己的证据。`followRequest` 按关联的调用尝试更新「本次计时」。非空工具增量可以先证明服务有回音，用户可见正文要等该次调用真的出现文本。宿主缺少足够的信号时，回执只保留已确认的阶段。看到回音或正文，也只能说明该步骤的调用有了对应输出。 [请求和调用关联](../src/client.js)

黄信封的 `foldContext` 从同一会话历史取出三段信息，交给 `YellowEnvelope` 和 `ReceiptEvidence` 显示。这里的「写入」指写入 DSH 执行步骤，文件是否发生改动需要另看工具证据。 [上下文回执](../src/client.js)

| 回执 | 读法 |
| --- | --- |
| 发出时 | 尽量用宿主确认入队时的活动作为观察位置。录屏里的按键与宿主记录各自留证。 |
| 送达时 | 以匹配 `user/message` 的轮次、步骤和时刻定位。相关工具分别列开始、结果和效果。先前发起的工具即使稍后返回，仍归到发起时所在的步骤。 |
| 该步随后 | 只找送达所在步骤中，写入之后的首个可见动作。它可能是正文、工具调用、工具结果，或该步没有可确认的后续动作。下一步的输出保留在会话中。 |

普通回执收起参数和原文，主动展开「高级证据」才查看当前权限可见的时间、序号、同批片段和工具。明确标记截断和省略。证据里的用户消息是 DSH 已写入该步的片段，完整模型输入需要宿主另外提供。工具报告成功与文件写入证据也分开显示。 [黄信封 T06 的实机历史](acceptance/acceptance-issue-10.md)

## 遇到异常时回到证据

- **等待模型时出错。** 展开「本次计时」，看当前尝试最后确认到了哪里。只有宿主提供明确错误时，界面才归到鉴权、网络或其他类别。普通超时会提示原因未确认。 [异常与重试实测](acceptance/acceptance-issue-5.md)
- **信件取走后又出现，或断线后状态不全。** 宿主确认退回时继续等待，确认撤回时结束等待。记录缺失停在待核实，重连后从宿主重新对账。 [退回与重连实测](acceptance/acceptance-issue-9.md)
- **在整理时原信被拿走。** 查看最新状态和保留下来的草稿。只有仍待发、可操作、同队列相邻的纯文本才能直接确认合并。含附件的原信独立保留。 [待发操作](acceptance/acceptance-issue-12.md) · [合并与竞争实测](acceptance/acceptance-issue-13.md)
- **急着改变当前任务。** 在 `0.3.0-rc.5` 的人工核对路径，请求停止后先观察宿主确认，再看旧队列。即使已请求停止，旧信也可能继续执行。用户再次明确确认才提交紧急稿，宿主会核对队列版本。 [紧急投递实测与限制](acceptance/acceptance-issue-14.md)

## 同一插件的阶段源码

按每一行的标签取对应源码。标签未随检出的仓库提供时，可直接用完整提交切换到同一份源码。每个节点都用[前面的安装步骤](#先把插件装到-dsh-web)加载 Web，或按该节点 README 选择包安装，再用「可跟做的入口」检查原生操作。历史记录注明各场景的真实宿主条件。

| 源码标签 | 完整提交 | 可跟做的入口 |
| --- | --- | --- |
| `day15-first-receipt` | `8b49620ac6f5e1550574af51fd76c0a72d6ed978` | 原生输入首发，查看受理，打开本次计时核对回音与首段正文。[首次受理](acceptance/acceptance-issue-2.md) · [服务回音](acceptance/acceptance-issue-4.md) |
| `day15-delivery-postmark` | `76d3c674d771ca7ab2ab73c75e93d9d51b10bb94` | 工具运行时用 Ctrl+Enter 插话、用 Enter 补一条普通消息，查看各自漂流瓶和邮戳。可切换主题后继续核对原信。[主题](acceptance/acceptance-issue-6.md) · [投递](acceptance/acceptance-issue-11.md) |
| `day15-queue-merge` | `69f4c4f6ed28ed8347485981bcb735aa8678f5a4` | 工具运行时发两条相邻纯文本，展开列表核对原文，勾选、预览并人工确认合并。[队列整理](acceptance/acceptance-issue-13.md) |
| `day15-urgent-delivery` | `4689435268b3aa64edb8dbc734d0f389b48b76e3` | 留一条普通待发消息，再填写紧急稿。请求停止、核对队列状态，确认后按宿主结果定位新信。[人工核对路径](acceptance/acceptance-issue-14.md) |
| `day15-yellow-envelope` | `143b64f76e18342dab56f9588814d770870a4b66` | 重做本文的只读任务与原生插话。实际写入后打开黄信封，核对发出时、送达时和该步随后。[黄信封](acceptance/acceptance-issue-10.md) · [Day15 验收状态](acceptance/acceptance-issue-27.md) |

在已有这些提交的仓库里，可以用独立工作目录加载示例阶段。

```powershell
git fetch origin --tags
git worktree add --detach ../day15-postmark day15-delivery-postmark
# 也可以用表中的完整提交替换命令里的标签。
```

这五个标签都早于 WhaleDock 更名，包版本均为 `0.1.0`，由教学标签区分源码内容。[实机录像](acceptance/acceptance-issue-27.md)和[阶段实测记录](day15-evidence/stages.json)保留了当时的界面、包标识和校验值。[父规格](https://github.com/TheYoungestMvp/WhaleDock/issues/1) 的 V0.1 到 V1.0 表格列的是交付规划。可靠隔离与手动恢复、后台与子 Agent 的完整处理、海洋成长与收藏等需按各自工单判断交付与验证状态。

## 再开一个真实会话跟做

1. 在 DSH 侧栏新建会话，确认新的空白聊天区没有上一会话的插话回执。使用本文相同的演示文件和只读指令。
2. 等真实工具开始。输入「先别改，先给我看提纲」并按 Ctrl+Enter。记下受理的时间与队列类型，等邮戳后记下实际轮次、步骤、写入时刻及等待时长。
3. 打开黄信封，指出送达步骤随后发生的第一个可见动作。从「高级证据」核对入队与写入对应的是同一封信。回原会话检查先前的回执仍属于原会话。
4. 为卸载重装核对，停止 DSH Web 进程，用同一配置启动一次去掉 `--patch` 的 Web，在新会话原生发送一条公开文本。恢复同一个补丁，再开新会话首发，核对只有一次插件反馈和一条实际写入。 [早期打包版 T01/T18 实测](acceptance/acceptance-issue-2.md)

记录 DSH 和插件版本、模型与适配器、浏览器、权限、操作顺序、各会话自己的受理和写入事件序号及时间，并附实际观察到的界面结果。只保留公开演示文稿和脱敏记录。上传前检查录屏里可见的地址、个人目录、凭据和会话标识。 [复验记录与范围](acceptance/acceptance-issue-27.md)
