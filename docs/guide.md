# Using WhaleDock

[Quick start](../README.md#quick-start) · [简体中文](guide.zh-CN.md) · [Day15 walkthrough in Chinese](day15-whaledock.md)

WhaleDock runs in DeepSeek Harness Web on Windows. The controls use Chinese labels. The first time you start Web, choose a workspace and set up a model in DSH. Check which folder the session actually uses before asking the agent to read files.

## Loading options

Choose **one** method per Web profile. The [manifest](../package.json) targets DSH `0.3.0-rc.5`. The examples use Node.js 24.23.0 with npm. Other hosts, desktop plugin managers and platforms have not been verified.

- **From source**, follow the [quick start](../README.md#quick-start). Use `npm ci` instead of `npm ci --omit=dev` if you plan to develop.
- **From a local tarball**, run the following in a fresh folder containing the file.

```powershell
tar -xzf whaledock-1.0.0.tgz
Set-Location package
npm ci --omit=dev
npm start
```

`npm start` generates `.whaledock.local.yml` in the plugin directory, then uses npx to run the pinned DSH version with that overlay. The first run may download DSH. The file contains your local path and is regenerated on each launch. Keep it private. The bundled [Cordis patch](../cordis.patch.yml) resolves the package by name and is separate from this path-based overlay.

**Already have the matching DSH CLI?** Run these commands in the plugin folder after installing dependencies. You can change directories before the final command.

```powershell
dsh --version
node scripts/patch.js
$patch = (Resolve-Path -LiteralPath .whaledock.local.yml).Path
dsh --profile web --patch $patch
```

## Reading a receipt

During a running turn, the default **Ctrl+Enter** targets the next step. **Enter** queues a new turn. If you changed these bindings in DSH, follow its send menu. The target is a request. The postmark tells you where the message actually landed.

| In the dock | What you can conclude |
| --- | --- |
| 正在提交 | The native composer started sending. |
| DSH 已接收 | DSH acknowledged this submission. A model response may still be pending. |
| 本轮下一步 / 下一轮 | The message is queued for the next step or the next turn. A claimed message may still be returned. |
| 已写入第 … 轮第 … 步 | DSH recorded the message in a specific step. This alone says nothing about whether the model followed it or changed a file. |
| 当前状态待核实 | The available history and queue cannot settle its status. Check the original session before sending again. |

Open **回执** (Receipts) and select **全部** (All) to include delivered messages. **待处理** keeps only items that need attention. The list follows the host queue, then groups delivered entries by turn and step. Identical text can have distinct receipts. Each wait uses the host timestamps of first enqueue and write when both are known. A live estimate uses the time this page first saw the message.

For a delivered steering message, open **黄信封** (Yellow envelope). Compare activity at enqueue, the receiving step and the first visible action afterward in that step. **高级证据** shows available event times, tool records and excerpts, subject to session access. Check the tool output separately for actual effects. A missing event or a truncated excerpt limits what the receipt can establish.

### Where did the time go?

**计时** follows the most recent native submission seen in this tab, through the first step that received it. Each retry has its own row. Call start is measured locally from submission. First response and first visible text use the host's first confirmed enqueue as their origin. Tool or reasoning output can register before any visible reply. If an event is missing, the corresponding time may be unknown. A timeout alone does not identify a cause.

## Working with the queue

With owner access in an ordinary session, open **回执** to edit or withdraw pending text, or move a message within its queue. For a merge, select consecutive text entries with **选入整理**, choose **整理所选消息**, review the draft and press **确认合并**. The first entry keeps its position and identity. Attachments stay separate.

If a message changes or gets claimed, review the preserved draft against the live queue. Use **以当前队列重新核对** for a conflict. If you lose the reply to a merge, use **向 DSH 核对原合并** to check the original operation before attempting any manual replacement.

### Changing course mid-task

**Stopping the foreground task can leave its queue intact.** Old messages may run before an urgent one. Use **紧急投递** (Urgent delivery) to check the foreground turn, background jobs and subagents separately. Only stop tasks you intend to interrupt.

1. Enter an urgent draft and use **查看旧消息队列** to review pending items. For staging, the foreground must be running and the verified queues must contain only your own pending text.
2. Choose **暂存旧信并请求停止**. Check both the held items and the actual end of the foreground turn. When eligible, press **确认单独发送紧急信**.
3. After that turn finishes, use **恢复此封旧信** for each held message in its original queue order. Restoring does not start a turn.

If staging is unavailable, review the native queues manually. Confirm the urgent send separately after the foreground ends. On a stop timeout, keep waiting or explicitly confirm ordinary queuing, which may let the old task continue. After a disconnect or a host restart, reopen the same session and recheck the original attempt. An unknown result is a reason to wait and inspect the host history.

## The ocean and your data

Click the whale to open the ocean. Select a bottle for its receipt. Drag the top edge to resize, use **Esc** to close an inspector, or navigate with **Tab** and **Enter** or **Space**. The dock respects reduced motion. Under **WhaleDock 偏好**, **极简模式** keeps the ocean folded and **临时休眠** pauses it for this page. Both keep the controls available.

| Where | What stays there |
| --- | --- |
| DSH | Session events and queues. Staging also stores the urgent draft, held messages and operation status in the host storage domain for recovery. |
| Browser tab | Queue edits, merge drafts and urgent drafts use session storage. A refresh can retain them. Closing the tab can lose unsaved work. |
| Browser profile and origin | Minimal mode uses local storage. Growth, decorations and the ten-species field guide use IndexedDB. Keep the same protocol, hostname and port. |

Pick up a daily shell, feed the fish while waiting or open **成长与换装**. The first two delivered messages per day earn growth, with bonuses for milestones. At two and four points you can equip the shell badge and starfish clip. **生物图鉴** records encounters.

Use **导出成长存档** before clearing site data. A growth archive contains local progress and deduplication fingerprints. Messages, held drafts, attachments and credentials are excluded. Import on localhost or HTTPS, review the preview and choose **确认覆盖** to replace shared progress. The most recent pre-import backup is available via **下载覆盖前备份**. The limit is 32 MiB. Invalid or cancelled imports preserve current progress.

## Upgrade and uninstall

Stop Web first. If you used a command-line overlay, replace it with the new launch command. For a persistent entry, back up the Web profile's `cordis.patch.yml`, update that entry to `id: whaledock` and point `name` at the absolute path to the new `src/host.js`. Run `dsh --profile web` without a second patch. Reload the same tab on the same origin. WhaleDock retains the former Whale Express storage keys and accepts earlier growth archives.

To unload, settle any held messages, stop Web and remove only the WhaleDock entry or omit the overlay. Start plain DSH Web again. Removing the plugin leaves DSH in charge of its session history.
