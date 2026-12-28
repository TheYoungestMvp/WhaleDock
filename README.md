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

回执跟随当前浏览器里的本地提交。每条回执观察该消息首次写入的执行步骤。刷新或重新打开页面后，可在 DSH 原生会话历史中查看已退休的提交回显及结果。

小鲸随 DSH 外观在浅色水彩和深色发光两种画风间切换。提交时小鲸前探，收到 DSH 受理证据后点头。首发等待从本页观察到受理时计时，切换主题时计时和动作继续。系统减少动态效果时，小鲸静态显示，文字回执仍可读。

点击小鲸会触发随空闲、等待和投递变化的动作。任务运行期间也可以戳气泡。互动只在当前页面播放，实际送达和错误会立即接管动作。开启减少动态效果时，互动以文字反馈。两个按钮均可用 Tab 定位，再按 Enter 或空格操作。

点击海面左下角的贝壳即可拾取，每天可拾取一枚，获得 1 点成长值。点开「成长与换装」可查看成长值、送达数、贝壳和成就。首次送达与首次送达本轮后续步骤各有 1 点成就奖励。每天前两封实际写入执行步骤的信各有 1 点送达奖励。重试或重新打开同一封信时，成长记录沿用 DSH 的投递标识。

成长值达到 2 点解锁贝壳徽章，达到 4 点解锁海星发夹。装饰可以随时摘下或更换，无需消耗成长值。成长和穿戴保存在浏览器 IndexedDB，同一浏览器配置和同一 DSH 站点地址下的会话共享。重启后使用相同的协议、主机名和端口即可恢复。清除站点数据会移除拾贝和穿戴记录。此后打开原有会话，DSH 仍可核实的送达记录会重新计入成长。

## 卸载与重装

停止用上述命令启动的 DSH Web 进程，再用同一配置运行 `dsh --profile web`。原生输入和历史仍由 DSH 管理。重装时重新加上同一个 `--patch $whalePatch` 参数。由配置管理器加载包时，对应的包级补丁为 `cordis.patch.yml`。

## 开发检查

```powershell
npm ci
npm run typecheck
npm pack --dry-run
```

工单验收在真实 DSH 会话中执行。[Issue #2 首次消息受理](docs/acceptance-issue-2.md) · [Issue #3 旧消息暂存能力](docs/acceptance-issue-3.md) · [Issue #4 模型回音与正文计时](docs/acceptance-issue-4.md) · [Issue #5 请求异常诊断与重试反馈](docs/acceptance-issue-5.md) · [Issue #6 双主题与受理动作](docs/acceptance-issue-6.md)

[Issue #20 气泡与小鲸鱼互动](docs/acceptance-issue-20.md) · [Issue #22 贝壳、成就与个性化装饰](docs/acceptance-issue-22.md)
