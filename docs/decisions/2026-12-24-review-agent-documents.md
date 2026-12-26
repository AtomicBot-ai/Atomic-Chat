---
date: 2026-12-24
title: "Keep Agent plan revisions separate from Pi history"
---

# 2026-12-24 — Keep Agent plan revisions separate from Pi history

- **Context**  
  Desktop must let a user revise a finalized proposal, leave the viewer and explicitly approve the saved text. Pi owns the original session transcript. It accepts text and images and can report several file operations in one turn.
- **Decision**  
  Store saved revisions and skip decisions with the thread's Agent preferences, keyed by proposal timestamp with a message ID fallback. Keep unsaved edits in the mounted review. Before sending, check the last finalized proposal, the saved revision, skip state and existing busy guards. Only Execute leaves planning mode after a successful submission.

  Send selected UTF-8 documents as bounded text snapshots in a JSON block alongside the prompt. Pi receives display names and contents. Reconstruct the input cards from those snapshots and keep local paths out of the block. Workspace results open through the same scoped reader as Project Files.
- **Consequences**  
  Text attachments consume context and are retained with the conversation. Total input text files are limited to 512 KiB per message. The plan warns about named files found in the workspace. An approved write records whether the target existed immediately before execution. Only successful file tools produce result cards. Writes without that evidence use Saved. Shell output and assistant prose cannot establish a file change.
- **Owner**  
  team
- **Links**  
  [Plan review](../../web-app/src/containers/PlanReview.tsx), [Pi inputs](../../web-app/src/lib/pi/attachments.ts), [File operations](../../web-app/src/lib/pi/file-results.ts)
