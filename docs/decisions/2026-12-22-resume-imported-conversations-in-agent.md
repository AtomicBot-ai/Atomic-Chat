---
date: 2026-12-22
title: "Resume imported conversations in Agent"
---

# 2026-12-22 — Resume imported conversations in Agent

- **Context** — Chat reads the thread message file. Agent also needs a Pi session to include previous turns in a follow-up.
- **Decision** — Offer Chat, Agent or both in Settings → Conversations → Chat history. Default to both. Keep a separate snapshot per source conversation and mode. Each Agent copy starts with a Pi v3 session containing the same visible user and assistant messages, IDs and timestamps as its thread. The header uses the task's own workspace. Import carries over no tools, permissions, source directory access or system prompts.
- **Consequences** — A repeat import can add a missing copy without overwriting an existing conversation. Both copies can share a project and continue independently. Pi applies the current model, tools and approval settings on the next turn. No agent runs during import.
- **Owner** — team
- **Links** — [Original chat import](2026-12-22-import-local-agent-chats.md), [Project grouping](2026-12-22-import-agent-projects.md), [Pi session writer](../../src-tauri/src/core/pi_agent/imported_session.rs)
