---
date: 2026-12-14
title: "Default new chats and agent tasks to Auto"
---

# Default new chats and agent tasks to Auto

- **Context** — Restricted sounded like a prohibition. Repeated approval prompts interrupted new tasks.
- **Decision** — Label the existing modes Manual and Auto. Start new chats, tasks and clones in Auto unless a saved choice or disabled global auto-approval selects Manual. An explicit composer choice takes precedence. Capture the mode at submission, including delayed sends.
- **Consequences** — Auto lets tools run commands, change or delete files and use the internet without per-call confirmation. Project restrictions still apply. Switching from Manual to Auto requires confirmation. Existing threads keep their recorded permissions and legacy threads keep their previous fallback.
- **Owner** — team.
- **Links** — [Approval preferences](../../web-app/src/hooks/useAgentMode.ts), [tool approvals](../../web-app/src/lib/mcp-approval.ts).
