---
date: 2026-12-21
title: "Derive chat results from the active conversation"
---

# 2026-12-21 — Derive chat results from the active conversation

- **Context** Chat and Agent can both contain attachments, code snippets and file references. Agent also records file writes. The workspace already has a resizable column for files and settings.
- **Decision** Derive the two lists from the active conversation. Cache each unchanged message while a later reply streams. Use the existing attachment viewer for user files and the scoped workspace reader for paths from assistant messages. Show remote file links with an explicit open action to avoid making requests on panel open.
- **Consequences** Editing a reply or removing a message updates the lists without a second persistent index. Only the active pane supplies results in split view. A file outside the thread's workspace roots must be attached by the user to receive a local preview.
- **Owner** team
- **Links** [Result collection](../../web-app/src/lib/chat-results.ts), [Panel](../../web-app/src/containers/ChatResultsPanel.tsx), [Workspace](2026-07-20-add-a-scoped-three-column-workspace-to-agent-threads.md)
