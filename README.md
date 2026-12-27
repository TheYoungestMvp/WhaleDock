# 小鲸快递 V0.1

小鲸快递在 DeepSeek Harness（DSH）的原生输入框上方显示投递回执与本次请求计时，并在会话任务运行时展示可投喂的鱼群。完整范围见 [SPEC](https://github.com/TheYoungestMvp/DSH_Plugin/issues/1)。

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

任务等待期间，点击海面任意位置可投喂，鱼群会向饵料游近、聚集并散开。用 Tab 聚焦「投喂鱼群」，再按 Enter 或空格可在海面中央投喂。海面跟随 DSH 配色。开启系统的减少动态效果后，海面静止，仍会显示投喂位置。

从原生输入框提交消息，任务开始、鱼群出现时就能发现海蓝鱼。点击输入框上方的「图鉴」可查看它的首次发现日期、发现次数和稀有度。切换 DSH 浅色与深色主题可查看两种形态，点击「逗逗它」可让它游近再游回。任务结束后也能打开图鉴。

每个会话的同一轮任务只计一次发现。收藏保存在当前浏览器的 IndexedDB 中，同一浏览器配置和同一 DSH 站点地址下的会话共享进度。重启后请使用相同的协议、主机名和端口。清除该站点的数据会清空收藏。

## 卸载与重装

停止用上述命令启动的 DSH Web 进程，再用同一配置运行 `dsh --profile web`。原生输入和历史仍由 DSH 管理。重装时重新加上同一个 `--patch $whalePatch` 参数。由配置管理器加载包时，对应的包级补丁为 `cordis.patch.yml`。

## 开发检查

```powershell
npm ci
npm run typecheck
npm pack --dry-run
```

工单验收在真实 DSH 会话中执行。[Issue #2 首次消息受理](docs/acceptance-issue-2.md) · [Issue #3 旧消息暂存能力](docs/acceptance-issue-3.md) · [Issue #4 模型回音与正文计时](docs/acceptance-issue-4.md) · [Issue #5 请求异常诊断与重试反馈](docs/acceptance-issue-5.md) · [Issue #19 鱼群与投喂](docs/acceptance-issue-19.md) · [Issue #21 第一张生物图鉴与跨会话收藏](docs/acceptance-issue-21.md)
