---
date: 2026-12-10
title: "Reclaim Splash drafts only after all holds end"
---

# 2026-12-10 — Reclaim Splash drafts only after all holds end

The shared draft cache has readers in core and unfinished jobs in Tauri.
The host restores job references from their journals before collecting.
It serializes collection against new job registration and takes the same
per-draft lock as the downloader. The lock lives beside the draft directories
so removing a draft cannot replace the lock inode.

Core grants a filesystem lease only when no binding, preparation or active
reader uses the directory. Tauri removes the files in the download ownership
receipt while that lease is held. A redirected path or an unexpected file
keeps the directory intact. Older copies can gain a receipt after the
downloader verifies their contents and identifies its previous lock.

- **Owner** — Atomic Chat desktop
- **Implementation** — [Draft cache](../../src-tauri/src/core/atomic_core/splash_draft_cache.rs)
