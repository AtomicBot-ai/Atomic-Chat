---
date: 2026-12-26
title: "Keep the selected profile and rebuild incomplete desktop extensions"
---

# 2026-12-26 — Keep the selected profile and rebuild incomplete desktop extensions

- **Context** — Windows startup could panic when a custom data drive was disconnected. An interrupted unpack left an extensions directory that passed the next startup check. A profile move copied absolute URLs that still pointed at the original location.
- **Decision** — Check the selected Windows store before services start. Let the user reconnect the drive and retry or quit, keeping their configured profile. Validate the extensions index and entry files on launch. Build a replacement beside the installed copy, use paths under the current profile, and swap only after every bundled entry point is present. Skip npm dependencies because the webview imports self-contained bundles. Record the app version after successful installation.
- **Consequences** — A failed unpack leaves the previous installation available. An upgrade temporarily needs space for both copies. Each launch checks one file per extension. A missing or unwritable profile requires the user to restore access.
- **Owner** — team
- **Links** — [Windows profile check](../../src-tauri/src/core/app/startup.rs), [Extension installation](../../src-tauri/src/core/extensions/install.rs), [Bundle contracts](../../tests/pre-install-tarballs.test.mjs)
