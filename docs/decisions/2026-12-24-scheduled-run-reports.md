---
date: 2026-12-24
title: "Keep a report for each scheduled run"
---

# 2026-12-24 — Keep a report for each scheduled run

- **Context**
  A scheduled task can reuse a chat and overwrite the same document. The previous answer passed to the next run is limited to 2,048 characters and fresh chats omit it.
- **Decision**
  Review the pinned task and next occurrence before saving. Keep the executed plan with the instructions. Changing the instructions clears the plan and starts a new task conversation.

  Record the source result as a completed history entry without reusing its conversation for execution. Save each successful run’s final reply and complete text document writes from its transcript in a private JSON file under `pi-agent/scheduled-reports`, keyed by the native run UUID. Only the history metadata travels with the schedule. Open the saved body by run ID without reading the current workspace or replaying a prompt.
- **Consequences**
  Existing runs keep their chat links. History survives pausing and uses the existing 100-entry limit. After the scheduler commits a removal, it prunes the associated files. An interrupted write between the report and schedule commits can leave an unreferenced file. Binary outputs and incremental patches without a complete document remain in the conversation.
- **Owner** — team
- **Links** — [Scheduler](../../src-tauri/src/core/scheduled_tasks/mod.rs), [reports](../../src-tauri/src/core/scheduled_tasks/reports.rs), [execution checkpoints](2026-12-15-execute-one-scheduled-step.md)
