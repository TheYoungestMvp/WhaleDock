<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
  <img alt="WhaleDock — See where your follow-up lands." src="docs/assets/banner.svg" width="100%">
</picture>

**WhaleDock** adds delivery receipts to [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web. When you send a follow-up mid-task, see which queue took it, how long it waited and the exact turn and step that received it.

[![WhaleDock 1.0.0](https://img.shields.io/badge/WhaleDock-1.0.0-235CFA)](CHANGELOG.md) [![DSH Web 0.3.0-rc.5](https://img.shields.io/badge/DSH_Web-0.3.0--rc.5-235CFA)](package.json)

[简体中文](README.zh-CN.md) · [Quick start](#quick-start) · [Guide](docs/guide.md) · [Contribute](CONTRIBUTING.md)

## Did it reach this turn?

You ask the agent to rewrite a paragraph. Halfway through, you add **“Hold off on edits. Show me the outline first.”** A bottle appears above the composer. DSH has accepted the message for the next step.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/ocean-dark.png">
  <img alt="WhaleDock above the composer, with one bottle waiting for the next step and one pending receipt" src="docs/assets/ocean.png" width="100%">
</picture>

The postmark reads **turn 1, step 2**. Open the yellow envelope and you can trace the message from step 1 to step 2, where the agent replied. The receipt tells you when it arrived. The reply tells you whether the agent followed it.

<details>
<summary>Open the delivery receipt from this run</summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/receipt-dark.png">
  <img alt="The follow-up was queued in step 1, written in step 2, then followed by visible text" src="docs/assets/receipt.png" width="100%">
</picture>

</details>

*DSH Web with a local test model. WhaleDock’s controls are in Chinese.*

## Quick start

On **Windows**, use PowerShell, Git and Node.js **24.23.0** with npm. Already have the plugin in your Web profile? [Update that entry](docs/guide.md#upgrade-and-uninstall) to avoid loading it twice.

```powershell
git clone https://github.com/TheYoungestMvp/WhaleDock.git
Set-Location WhaleDock
npm ci --omit=dev
npm start
```

This starts DSH Web `0.3.0-rc.5` via npx with a local plugin patch. The first launch may download DSH. Open the local address printed in the terminal, choose a workspace and configure a model in DSH.

1. In a new session, ask the agent to summarize a file you can share. Look for **DSH 已接收** (accepted).
2. While the agent is working, type “Just give me the headings” and press **Ctrl+Enter**. By default, **Enter** queues a new turn instead.
3. Open **回执** (receipts) or click the bottle. Once the message lands, open **黄信封** (yellow envelope) to inspect the step.

[Install from a tarball or use your own DSH CLI](docs/guide.md#loading-options) · [Try a timed example in Chinese](docs/day15-whaledock.md)

## While the agent works

- **Check the wait.** Open **计时** to distinguish a model call, its first response and the first visible text, including retries.
- **Tidy the queue.** Edit or withdraw pending text, reorder messages or combine adjacent text entries. If one changes, review the draft again before merging.
- **Change course.** Owners can hold eligible text messages, request a stop, then confirm an urgent send and restore the originals individually. [Stopping alone can leave old messages queued.](docs/guide.md#changing-course-mid-task)
- **Keep the ocean or fold it away.** Pick up a shell, feed the fish or use minimal mode. The receipts stay available either way.

## Under the hood

WhaleDock uses the native `conversation.input.dock` slot. It matches queue changes to session events by message ID. If a message disappears without a recorded outcome, its status stays unresolved until DSH provides more evidence.

[Architecture and tests](CONTRIBUTING.md) · [Acceptance records (中文)](docs/acceptance/README.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md)

[WhaleDock](https://github.com/TheYoungestMvp/WhaleDock) is an independent plugin. This repository has no declared license.
