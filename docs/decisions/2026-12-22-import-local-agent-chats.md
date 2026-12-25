---
date: 2026-12-22
title: "Import local agent conversations as ordinary chats"
---

# 2026-12-22 — Import local agent conversations as ordinary chats

- **Context**
  Users want to continue a Codex or Claude Code conversation in Atomic Chat. The local JSONL files contain model instructions, tool inputs and outputs, and other records alongside the visible conversation.
- **Decision**
  Scan the selected agent’s local history on request in Settings → Conversations → Chat history → Import. Resolve the same config homes as Launch. The desktop backend returns titles, dates, import status and source-scoped identifiers. It discovers the files again for import and accepts only identifiers in that set. It copies user and assistant text into the ordinary chat store and publishes the thread metadata last. Source files stay untouched.
- **Consequences**
  Imported chats can be searched and continued with a model in Atomic Chat. They carry no workspace access, executable tool state or attachments. A source UUID identifies one snapshot per agent. A second import skips that snapshot, preserving local edits. To take a newer snapshot the user must first remove the local copy. No background sync runs.
- **Owner** — team
- **Links** — [Desktop importer](../../src-tauri/src/core/threads/agent_history/mod.rs), [Selection dialog](../../web-app/src/containers/AgentHistoryCard.tsx)
