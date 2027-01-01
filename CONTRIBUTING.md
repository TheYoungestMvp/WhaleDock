# Contributing to WhaleDock

Reports and patches in English or Chinese are welcome. 欢迎用中文提交反馈和改动。For sensitive reports, follow [SECURITY.md](SECURITY.md).

## Work locally

The project targets Windows with Node.js 24.23.0, npm and DSH Web `0.3.0-rc.5`. Use PowerShell in the repository root.

```powershell
npm ci
npm run typecheck
npm test
npm pack --dry-run
```

DSH loads the JavaScript directly. TypeScript checks JS and the local host declarations with `noEmit`. The tests use Node's built-in runner and an in-memory inbox to exercise the registered queue RPC. They do not require an account, model or live DSH session.

Use `npm start` for a manual check with DSH. If your Web profile already loads this plugin, [update the existing entry](docs/guide.md#upgrade-and-uninstall) instead. To separate test data, set `DSH_HOME` to an empty temporary directory for this shell before starting DSH and use a disposable workspace. A fresh profile needs its own model configuration.

## How a follow-up becomes a receipt

```mermaid
flowchart TD
    A[DSH composer] --> B[Next step or next turn]
    B --> C[DSH session log]
    B -->|Inbox projection| D[WhaleDock client]
    C -->|Step and message events| D
    D --> E[Postmark and yellow envelope]
    D -->|Owner action| F[WhaleDock host]
    F -->|Recheck and update| B
    F -->|Urgent staging| G[DSH storage domain]
```

- [Client](src/client.js) registers the `conversation.input.dock` slot using DSH's shared React. Start with `observeReceipts` for the local submission and `followRequest` for model attempts. `foldInbox` and `foldContext` build the mailbox and step history.
- [Host](src/host.js) checks owner access on `/whaledock` and `/whaledock-staging`. It rechecks the active session and queue before a write. [Urgent staging](src/urgent-staging.js) keeps held items and operation IDs across restarts.
- [Contract](src/dsh-contract.d.ts) describes the DSH interfaces used here. Keep the host target, runtime dependencies, shrinkwrap and launcher version in sync. Preserve the legacy browser keys and staging domain when changing storage.

## Before opening a pull request

- Explain what the user did, which queue was involved and what changed. Keep unrelated refactors separate.
- For delivery changes, send the same text twice, check each ID gets its own receipt and reconnect before delivery. Look for a confirmed write or an unresolved state. For queue changes, test a competing edit and a message with an attachment.
- For UI changes, check both themes, a narrow window, keyboard operation and reduced motion. Use [the guided scenario](docs/day15-whaledock.md) or [the acceptance index](docs/acceptance/README.md) for a specific regression.
- Record which checks ran. Remove private messages, local paths, login links and identifiers from evidence. Update both README files and guides when behavior changes.

## Packaging

Run `npm pack` in the root. The result is a local tarball with the npm shrinkwrap. Install it [in a fresh directory](docs/guide.md#loading-options) outside the checkout, so the repository's dependencies cannot mask a missing file. The Windows [workflow](.github/workflows/ci.yml) exercises this install and imports the host. A live Web check remains separate.

Review the [release checklist and draft](docs/release.md) before tagging. The package stays private on npm.
