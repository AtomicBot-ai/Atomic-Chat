---
date: 2026-12-22
title: "Group imported chats by working folder"
---

# 2026-12-22 — Group imported chats by working folder

- **Context**
  A user may work on the same project in Codex and Claude Code. The two agents use different identifiers for chats, and unrelated projects often share a directory name.
- **Decision**
  Offer project grouping when the selected agent reports a usable working folder. Prefer a single Codex workspace root and otherwise use the recorded working directory. Exclude the home directory, volume roots and relative paths. Show the path in the local preview. Store a digest of the normalized path on the Atomic Chat project so a rename preserves the connection. Allocate a fresh project ID and disambiguate name collisions. A user can also file a previously imported chat that has no project.
- **Windows**
  Match drive and UNC paths case-insensitively across slash styles and verbatim prefixes. Keep the original letter case in the preview. Exclude drive and share roots. Folders that differ only by case on a case-sensitive Windows volume share a project.
- **Consequences**
  No folder is opened, copied or granted to an agent. The project list must be saved before a thread can refer to it. If the transcript cannot be copied, the project can remain empty and a retry reuses it. Chats already assigned to a project stay there. Different paths to the same files, such as symlinks, can result in separate projects.
- **Owner** — team
- **Links** — [Local chat import](2026-12-22-import-local-agent-chats.md), [Project storage](../../web-app/src/services/projects/default.ts)
