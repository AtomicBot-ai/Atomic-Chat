---
date: 2026-12-15
title: "Execute one occurrence and checkpoint its result"
---

# 2026-12-15 — Execute one occurrence and checkpoint its result

- **Context**
  Replaying an instruction such as “every hour, add 100 to a counter” verbatim led an agent to create scripts and attempt to schedule itself. A shared thread retained these setup attempts, and context compaction could obscure the last actual result.
- **Decision**
  The desktop scheduler owns timing. Scheduled Pi sessions receive one-occurrence instructions and a bounded previous answer as user-level data. Only the final text is eligible, up to 2,048 characters. A fresh conversation receives no previous text.

  Unambiguous integer addition counters run locally without Pi or shell tools. Each occurrence records the calculation and its result in the task conversation. The scheduler saves a typed numeric checkpoint even when a fresh conversation is used. Older tasks without that checkpoint begin at the specified initial value. No workspace files or prior assistant prose are used to reconstruct a counter.

  The task checkpoint and completion status are saved in one scheduler update. A failed, repeated or interrupted completion cannot advance it. Editing the instructions or resetting the conversation clears it.
- **Consequences**
  Explicitly requested work involving files, services or additional operations still uses Pi. A failure between writing the chat transcript and committing the checkpoint can leave a visible result for an interrupted run. Only committed results count towards the next step.
- **Owner** — team
- **Links** — [Execution](../../web-app/src/lib/scheduled/execution.ts), [Scheduler](../../src-tauri/src/core/scheduled_tasks/mod.rs), [Creation skill](2026-12-15-guide-agent-scheduling.md)
