---
date: 2026-12-25
title: "Confirm original project folders during chat import"
---

# 2026-12-25 — Confirm original project folders during chat import

- **Context** — Grouping by folder puts imported conversations in the correct project, but the agent starts in a private directory without the project files.
- **Decision** — Keep grouping independent of access. Preselect original folders for Codex and Claude Code. Users can turn this off or review all selected paths and explicitly confirm read and write access before import. Match each confirmed path against the transcript again, then verify the local directory and its canonical identity. Skip unavailable folders, redirects, UNC shares and secure projects. Never create or copy source folders.
- **Consequences** — A linked chat uses the original folder. Initialize an unset project working directory and its separate read-only file browser from that folder. Preserve manual choices. An existing import can acquire a folder without replacing messages, session history or project membership. Clear approvals tied to its previous working directory. Listing chats alone never probes their folders.
- **Owner** — team
- **Links** — [Project grouping](2026-12-22-import-agent-projects.md), [Resuming imported chats](2026-12-22-resume-imported-conversations-in-agent.md), [Importer](../../src-tauri/src/core/threads/agent_history/mod.rs)
