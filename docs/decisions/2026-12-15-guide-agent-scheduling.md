---
date: 2026-12-15
title: "Guide scheduling requests with a bundled skill"
---

# 2026-12-15 — Guide scheduling requests with a bundled skill

- **Context**
  A user asking for recurring work could get platform questions or a proposal to write a script. Copying part of the original request into a draft could also leave the next agent guessing which number to carry forward.
- **Decision**
  Keep the existing confirmation card and the same desktop scheduler. Load the enabled, bundled `schedule-task` instructions for scheduling requests in Chat and Agent when `schedule_task` is available. Implicit guidance applies to the current request only. Plan mode and scheduled Pi runs omit this skill and tool.

  Complete requests can still produce a draft locally. For an unambiguous running total, separate the initial value, increment and cadence. Show the first three expected values on the draft only. The scheduled agent receives instructions for one step and reads the previous result from the task conversation.
- **Consequences**
  The skill is also available for explicit selection. An intent hint cannot activate a schedule. Context-dependent instructions and unsupported limits still require interpretation by a tool-capable model. A running total depends on the shared task history and the model following the instructions.
- **Owner** — team
- **Links** — [Desktop scheduler](2026-12-14-schedule-desktop-agent-tasks.md), [Skill](../../src-tauri/resources/agent-skills/schedule-task/SKILL.md)
