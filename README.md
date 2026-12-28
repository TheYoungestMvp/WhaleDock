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

展开「消息追踪与送达回执」，可以查看本轮插话、下一轮排队和已有回执。相同文字的不同提交各有一条记录。列表标明 DSH 已接收、已领取和已写入。

列表按会话恢复。实际写入后，每条消息有一枚标明轮次和步骤的邮戳。同一会话、同一轮、同一步写入的多封信显示在同批回执中，每封信单独显示从首次确认入队到实际写入的耗时。等待期间显示距本页首次观察的约数。历史缺少入队时间时显示「等待时间未知」。

## 整理待发消息

宿主允许时，可以在「消息追踪与送达回执」编辑或撤回纯文本，或将消息在同一队列内上移、下移。重排保留消息标识和随附内容。含附件或其他非文本内容的原条仍在列表中独立展示。

编辑时可以核对原文、最新状态和当前草稿。消息被改动、领取或无法核实时，保存会暂停。如果最新原条仍可编辑，可以核对后选「以最新原条继续」，再决定是否保存。草稿保存在当前页面内存中，可在同一标签页切换会话或重新连接后继续核对。

要合并多条纯文本，勾选每封信的「选入整理」，然后点「整理所选消息」。在队列原有顺序下核对原文，修改草稿，再点「确认合并」。当同一队列中连续的原信均通过宿主核对时，整理稿占用第一封的位置。含附件的消息单独保留。

原信被领取或改动时，整理面板保留草稿并逐条显示最新状态。选「以当前队列重新核对」后，可以依据仍在等待的原信调整草稿，再单独确认。跨队列、所选消息不连续或结果待核实时，可以检查回执、逐条处理待发消息，并按需复制草稿到 DSH 原生输入框。

## 卸载与重装

停止用上述命令启动的 DSH Web 进程，再用同一配置运行 `dsh --profile web`。原生输入和历史仍由 DSH 管理。重装时重新加上同一个 `--patch $whalePatch` 参数。由配置管理器加载包时，对应的包级补丁为 `cordis.patch.yml`。

## 开发检查

```powershell
npm ci
npm run typecheck
npm pack --dry-run
```

工单验收在真实 DSH 会话中执行。[Issue #2 首次消息受理](docs/acceptance-issue-2.md) · [Issue #3 旧消息暂存能力](docs/acceptance-issue-3.md) · [Issue #4 模型回音与正文计时](docs/acceptance-issue-4.md) · [Issue #5 请求异常诊断与重试反馈](docs/acceptance-issue-5.md) · [Issue #7 多条待发送消息追踪](docs/acceptance-issue-7.md) · [Issue #8 送达邮戳与同批回执](docs/acceptance-issue-8.md) · [Issue #12 待发消息操作](docs/acceptance-issue-12.md) · [Issue #13 多封信手动整理与合并](docs/acceptance-issue-13.md)
