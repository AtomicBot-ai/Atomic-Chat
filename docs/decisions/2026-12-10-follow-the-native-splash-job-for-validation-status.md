---
date: 2026-12-10
title: "Follow the native Splash job for validation status"
---

# 2026-12-10 — Follow the native Splash job for validation status

The desktop downloader took six minutes to hash an 11.4 GB model in a debug build. When the webview reloaded during the download, the native job finished but its original JavaScript caller was gone. The validation toast then lacked the completion event that normally closes it.

Use the native job event and saved job state to close validation when transfer ends. Ignore a late validation event for a job that has already advanced. Optimize the existing SHA-256 crates for speed in debug and release builds. The downloader and the core continue to verify the bytes before installing a source.

- **Owner** team
- **Links** [Download notifications](../../web-app/src/containers/DownloadManegement.tsx), [Rust build profiles](../../src-tauri/Cargo.toml)
