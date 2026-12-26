---
date: 2026-12-22
title: "Import external conversations only into Agent"
---

# 2026-12-22 — Import external conversations only into Agent

- **Context** — Separate Chat and Agent copies diverge as soon as the user continues either one. Codex and Claude Code users need a single place to resume their work.
- **Decision** — Each source conversation has one import destination in Agent. The importer accepts only the Agent IDs it discovers, keeps the existing Agent ID format and writes the visible history and Pi session together. Project grouping remains optional.
- **Consequences** — Existing Agent imports are recognized and keep their local changes. Older Chat imports remain untouched. Users who previously imported only into Chat can select the original history again to create an Agent session. No background migration or synchronization runs.
- **Owner** — team
- **Links** — Supersedes the destination choices in [local chat import](2026-12-22-import-local-agent-chats.md) and [Agent sessions](2026-12-22-resume-imported-conversations-in-agent.md).
