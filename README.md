# 小鲸快递 V0.1

小鲸快递在 DeepSeek Harness（DSH）的原生输入框上方显示投递回执、本次请求计时和待发消息追踪。完整范围见 [SPEC](https://github.com/TheYoungestMvp/DSH_Plugin/issues/1)。

## 在 DSH Web 中加载

实现以 DSH **0.3.0-rc.5** 的 Web 插件接口为目标。用 `dsh --version` 核对宿主版本，实机结果以验收记录为准。

在源码目录运行以下 PowerShell 命令。也可以先用 `npm pack` 生成 `whale-express-0.1.0.tgz`，然后解包并从解出的 `package` 目录运行。插件运行时使用 DSH 自带的 React，无需安装插件 npm 依赖。

```powershell
$whaleHost = (Resolve-Path -LiteralPath 'src/host.js').Path.Replace('\', '/')
$whaleName = ConvertTo-Json -InputObject $whaleHost -Compress
$whalePatch = Join-Path ([System.IO.Path]::GetTempPath()) 'whale-express-v0.1.patch.yml'
@('- insert:', '    - id: whale-express', "      name: $whaleName") |
    Set-Content -LiteralPath $whalePatch -Encoding utf8NoBOM

# 切换到想在 DSH 中打开的工作区后，再启动。
dsh --profile web --patch $whalePatch
```

按 DSH 打印的本地地址打开原生界面。新建空白会话，从原生输入框发送一条普通消息。输入框进入原生发送阶段时显示「正在提交」。DSH 提供这条提交的受理回显后，同一状态行显示「DSH 已接收」。若原生输入框结束提交时仍无受理证据，状态行提示核对会话记录。

展开「本次计时」查看 DSH 受理、模型调用启动、首个有效回音和首段正文。回音与正文耗时从宿主首次确认入队起算。调用启动使用当前页面观测到的时间，从原生提交起算。工具增量和有内容的推理可确认服务回音，正文时间等到首个非空正文。每次重试有独立的调用记录。宿主事件或起点缺失时，对应时间显示为不可确认。

模型调用失败时，回执显示该次尝试最后已确认的阶段。展开「本次计时」查看各次尝试的结果及相应提示。错误类型来自宿主提供的错误码或 HTTP 状态。普通超时显示「原因未确认」。

「本次计时」跟随当前浏览器里的最近一次本地提交。每条请求计时观察该消息首次写入的执行步骤。

展开「消息追踪与送达回执」，可以查看本轮插话、下一轮排队和已有回执。相同文字的不同提交各有一条记录。列表标明 DSH 已接收、已领取和已写入，并提示可用的原生队列操作。

列表按会话恢复。实际写入后，每条消息有一枚标明轮次和步骤的邮戳。同一会话、同一轮、同一步写入的多封信显示在同批回执中，每封信单独显示从首次确认入队到实际写入的耗时。等待期间显示距本页首次观察的约数。历史缺少入队时间时显示「等待时间未知」。

领取后退回的消息回到宿主确认的队列，带有「曾退回队列」标记。收到明确撤回记录时显示「已从队列撤回」。连接恢复后，列表先核对宿主的队列与会话记录，仅从队列消失的消息显示「当前状态待核实」并保留最后确认状态。已有的送达回执按消息标识恢复，每条只显示一枚邮戳。核对过程只读取宿主记录，重新发送由用户使用原生输入框发起。

展开「紧急投递」填写紧急稿。前台任务运行时，可以请求停止。界面分别显示 DSH 受理停止请求、该轮前台的结束结果和新信写入位置。点击「查看旧消息队列」核对各条旧信，可用 DSH 原生队列处理旧信。旧消息仍可能继续执行，留在队列中的旧信可能先于新信写入。前台结束后，核对当前队列并点「确认发送紧急信」才会提交新信。

DSH 0.3.0-rc.5 当前采用 Q45 A（人工核对旧消息队列）。可靠暂存与逐条恢复仍待在真实 DSH 中通过 T10 验收。

停止超时后，可以继续等待、在原生会话中处理当前任务，或选择「转为普通排队」。阅读原任务可能继续运行的提示，再点「确认转为普通排队」。草稿和原提交标识保存在当前浏览器标签页。刷新或断线恢复后，插件按原标识核对 DSH 队列及会话历史。证据缺失时显示待核实，保留原稿并锁定再次发送。

## 卸载与重装

停止用上述命令启动的 DSH Web 进程，再用同一配置运行 `dsh --profile web`。原生输入和历史仍由 DSH 管理。重装时重新加上同一个 `--patch $whalePatch` 参数。由配置管理器加载包时，对应的包级补丁为 `cordis.patch.yml`。

## 开发检查

```powershell
npm ci
npm run typecheck
npm pack --dry-run
```

工单验收在真实 DSH 会话中执行。[Issue #2 首次消息受理](docs/acceptance-issue-2.md) · [Issue #3 旧消息暂存能力](docs/acceptance-issue-3.md) · [Issue #4 模型回音与正文计时](docs/acceptance-issue-4.md) · [Issue #5 请求异常诊断与重试反馈](docs/acceptance-issue-5.md) · [Issue #7 多条待发送消息追踪](docs/acceptance-issue-7.md) · [Issue #8 送达邮戳与同批回执](docs/acceptance-issue-8.md) · [Issue #9 消息退回与断线恢复](docs/acceptance-issue-9.md) · [Issue #14 紧急投递与人工确认](docs/acceptance-issue-14.md)
