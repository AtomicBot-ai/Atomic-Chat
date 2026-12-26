---
date: 2026-12-23
title: "Import Pi and GitHub Copilot CLI sessions into Agent"
---

# 2026-12-23 — Import Pi and GitHub Copilot CLI sessions into Agent

- **Context** — A Pi file can contain alternative branches. Copilot CLI journals include streaming fragments, tool events and messages from subagents.
- **Decision** — Follow Pi's last entry back through its parents, including non-message links. For Copilot CLI, take displayed prompts and complete replies from the main conversation. Both readers pass visible text through the existing Agent importer and use the working folder only for optional project grouping.
- **Consequences** — Alternate Pi branches stay in the original file. Each imported conversation gets its own local session. An identical session UUID from another source creates a separate chat. A shared project path can place both chats in one folder.
- **Owner** — team
- **Links** — [Agent-only import](2026-12-22-agent-only-history-import.md), [Pi session format](https://docs.pi.dev/latest/session-format), [Copilot CLI session files](https://docs.github.com/en/copilot/how-tos/copilot-cli/cli-best-practices)
