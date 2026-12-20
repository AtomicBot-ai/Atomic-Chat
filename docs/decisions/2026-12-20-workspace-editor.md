---
date: 2026-12-20
title: "Edit workspace text in file tabs"
---

# 2026-12-20 — Edit workspace text in file tabs

- **Context:** Opening a second file previously replaced the first preview. A concurrent change could invalidate the original contents.
- **Decision:** Keep separate tabs, retain unsaved edits in memory and expose editing in the docked preview for writable roots. Confirm the resolved path natively, check the original contents and replace the file via a sibling temporary file.
- **Consequences:** Find operates on the open file. The change view shows the span between the common prefix and suffix. Drafts do not survive a restart. Another writer can still race the final rename.
- **Owner:** @asnwXLR8
- **Links:** [File commands](../../src-tauri/src/core/workspace_files/mod.rs)
