---
date: 2026-12-21
title: "Keep Server Activity details under user control"
---

# 2026-12-21 — Keep Server Activity details under user control

- **Context** — Activity previously selected the first incoming request and reserved space for its details. Clearing the log emptied the UI even if the core rejected the command.
- **Decision** — Follow the [Server prototype](https://github.com/AtomicBot-ai/atomic-chat-interface-prototype/tree/a59e62d8b8e175ea11ad965f212477da8cce6afa/web-app/src/routes/api). Open the inspector only on selection. Preserve that selection while the request remains in the retained log. Confirm a clear, wait for the core, discard older snapshots and read the ring again.
- **Consequences** — A failed clear leaves the log available for retry. The compact 640 px column stacks details under the list at supported font sizes. Search and filters affect the list alone. The summary and 15-second bars share the same five-minute window over the in-memory log, which retains at most 500 entries. No additional request data is stored.
- **Owner** — team
- **Links** — [Activity](../../web-app/src/routes/api/activity.tsx), [request feed](../../web-app/src/hooks/useApiServerLogFeed.ts), [previous layout](2026-10-22-stack-activity-request-details-under-the-list-when-narrow.md)
