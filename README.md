# 小鲸快递 V0.1

小鲸快递在 DeepSeek Harness（DSH）的原生输入框上方显示投递回执与本次请求计时。完整范围见 [SPEC](https://github.com/TheYoungestMvp/DSH_Plugin/issues/1)。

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

标准模式先显示紧凑状态。等待约 3 秒、工具长时间运行或本轮插话入队时，海洋可自动展开。开始输出正文或持续输入时会收小。DSH 确认本轮完成时，海洋可短暂庆祝，约 5 秒后收起。手动收起后，本轮的等待、插话和完成都保留紧凑状态，随时可以手动展开。

用「展开海洋」打开面板。拖动上缘的短横条调整高度，也可以聚焦短横条后使用方向键。首次展开以 120 px 为初值，空间充足时可调至 300 px。窗口空间紧张时，海洋缩小，长草稿可在原生输入框内滚动。

「极简模式」将海洋收为文字状态行，偏好保存在当前浏览器。「临时休眠」暂停海洋和庆祝动效，在此页面切换会话时仍生效。两种模式都可通过「本次计时」查看回执，并通过 DSH 的原生队列编辑或撤回待发消息。页面切到后台时海洋停止绘制，返回后按当前会话状态恢复。

回执跟随当前浏览器里的本地提交。每条回执观察该消息首次写入的执行步骤。刷新或重新打开页面后，可在 DSH 原生会话历史中查看已退休的提交回显及结果。

## 卸载与重装

停止用上述命令启动的 DSH Web 进程，再用同一配置运行 `dsh --profile web`。原生输入和历史仍由 DSH 管理。重装时重新加上同一个 `--patch $whalePatch` 参数。由配置管理器加载包时，对应的包级补丁为 `cordis.patch.yml`。

## 开发检查

```powershell
npm ci
npm run typecheck
npm pack --dry-run
```

工单验收在真实 DSH 会话中执行。[Issue #2 首次消息受理](docs/acceptance-issue-2.md) · [Issue #3 旧消息暂存能力](docs/acceptance-issue-3.md) · [Issue #4 模型回音与正文计时](docs/acceptance-issue-4.md) · [Issue #5 请求异常诊断与重试反馈](docs/acceptance-issue-5.md) · [Issue #17 海洋面板缩放与手动收起](docs/acceptance-issue-17.md) · [Issue #18 智能展开、极简与临时休眠](docs/acceptance-issue-18.md)
