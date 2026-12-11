---
date: 2026-12-09
title: "Share Splash draft transfers by pinned content"
---

# 2026-12-09 — Share Splash draft transfers by pinned content

The model's target and adapter belong to its own job. Several jobs can request the same pinned draft. Giving the shared transfer the first job's cancellation token makes pausing or cancelling that job interrupt every user of the draft.

The draft writer has its own cancellation token. Each running job subscribes to the same writer and can leave independently. The final subscriber cancels the writer. New demand waits for the old writer and its validation tasks to drain before reopening partials. An operating system file lock prevents a second macOS process from writing the same directory.

The job journal records the draft key before transfer. Resuming reconstructs the original plan and the same draft path. The download queue attributes the shared bytes to the first active subscriber and moves that accounting when it leaves. Legacy cleanup cannot touch the shared draft directory or the transfer journals.

- **Owner** — Atomic Chat desktop
- **Implementation** — [Shared draft writer](../../src-tauri/src/core/atomic_core/splash_drafts.rs)
