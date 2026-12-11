---
date: 2026-12-08
title: "Clone a settled Pi branch"
---

# Clone a settled Pi branch

An agent task has two histories. Pi resumes a JSONL session. The sidebar and transcript read Atomic Chat thread and message files. Cloning rebuilds both histories from the active leaf's ancestry, retaining tool results and compaction entries.

The renderer projects the snapshot through the same message conversion as normal Pi history. The host checks the session and leaf IDs again when publishing the copy, serializing the check with session startup and RPC submission. A new task has its own session ID and profile. Its thread metadata becomes visible after both histories have been written.

Owner: team
