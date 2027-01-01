# GitHub setup and first release

These are suggested settings and draft copy. The manifest already says `1.0.0`. Check GitHub Releases and remote tags for an existing release before assigning a version.

## Repository home

**Description**

> Delivery receipts for DeepSeek Harness Web. See which step received a follow-up, inspect model timing and manage the queue from the composer.

**Topics**

```text
deepseek deepseek-harness dsh whaledock cordis plugin developer-tools coding-agent message-queue javascript
```

Use the repository's [English README](../README.md) as the entry point. Keep the [Chinese version](../README.zh-CN.md) one click away. Leave Website empty unless you have a maintained project page. Show Releases in the sidebar once a package is available. Upload [social-preview.png](assets/social-preview.png) (1280 × 640) under **Settings → General → Social preview**. Use the [editable card](assets/social-preview.svg) for future changes and the [standalone whale](assets/logo.svg) as the plugin mark.

## Release checklist

1. Review the distribution terms. The repository has no declared license. Confirm the intended license with the author before presenting it as licensed open source.
2. Compare the intended commit, tags and existing releases. If `v1.0.0` already exists, keep it intact and choose the next appropriate version. Align `package.json`, the root entry in `npm-shrinkwrap.json`, the README badges and the example filenames. Finalize [the changelog](../CHANGELOG.md) with the actual release date.
3. Run [the checks](../CONTRIBUTING.md#work-locally) from a clean checkout. Inspect `npm pack --dry-run`. Keep test fixtures, recordings, local patches and credentials out of the package. Run `npm pack` and install the tarball in a fresh folder. Confirm a single dock loads and a mid-turn follow-up gets a receipt. Unload once to check native input.
4. Once approved for release, use an annotated version tag on the verified commit. Attach the tested `.tgz` to the GitHub Release. Generate its checksum with `Get-FileHash -Algorithm SHA256 .\whaledock-1.0.0.tgz` and include the actual value with the asset. Keep `private: true` and skip npm publication.

## Suggested release title

**WhaleDock v1.0.0 — A receipt for your follow-up**

## Release notes

You send “Show me the outline first” while an agent is working. Did it reach the current turn? WhaleDock shows where DSH queued the message and stamps the turn and step that received it.

- Open the yellow envelope to compare what was happening at enqueue, at delivery and immediately afterward.
- Check model attempts and the first visible text. Edit pending messages or combine adjacent text entries before they leave the queue.
- For a change of plan, review eligible text messages, hold them and request a stop. Confirm the urgent send separately, then restore held messages one at a time.

**Install on Windows** with Node.js 24.23.0 and npm. Download the attached `whaledock-1.0.0.tgz` into an empty folder and run the following in PowerShell.

```powershell
tar -xzf whaledock-1.0.0.tgz
Set-Location package
npm ci --omit=dev
npm start
```

The tarball includes both README files. View the illustrations and full guides on GitHub.

The launcher uses DSH Web `0.3.0-rc.5` via npx. Choose a workspace and configure a model in DSH. The plugin controls are in Chinese. Other DSH versions, platforms and desktop plugin managers remain unverified.

Upgrading from Whale Express? Replace the old entry and keep the same browser profile and site address. Load only one copy. Stopping alone can leave old messages queued. Check their status before sending again.

[English guide](https://github.com/TheYoungestMvp/WhaleDock/blob/main/docs/guide.md) · [中文指南](https://github.com/TheYoungestMvp/WhaleDock/blob/main/docs/guide.zh-CN.md)

## Naming later releases

Use `v1.0.1` for compatible fixes, `v1.1.0` for compatible features and `v2.0.0` for breaking changes. For example, a candidate for the next minor release would be `v1.1.0-rc.1`. Name each release after the most useful change and list the DSH version tested. Keep the existing `day15-*` tutorial tags separate from product versions.
