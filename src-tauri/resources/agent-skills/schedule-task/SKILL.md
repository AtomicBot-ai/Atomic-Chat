---
name: schedule-task
description: Propose one-time or recurring agent work, reminders and changes to existing scheduled tasks in Atomic Chat. Use for requests such as “send me a digest every Friday” or “do this every two hours”.
version: 1.0.0
requires_tools: [schedule_task]
platforms: [darwin, linux, win32]
---

# Schedule work in Atomic Chat

For a request to do work later, use `schedule_task` first. Leave the work itself for the scheduled run. Skip workspace discovery, scripts, OS schedulers and platform questions. Respect explicit requests for another service or for an explanation only.

- Use `create` with a short title and a self-contained prompt in the user's language. Describe **one run**. Resolve “do this” from the conversation because the task starts in its own chat. Preserve the requested inputs, sources and output.
- Put the cadence in the tool arguments. Every N hours means `hourly` with interval N. Omit time unless specified. For weekdays use `weekly` with weekdays [1,2,3,4,5]. Supply local HH:mm for calendar schedules and a date for `once`. Use the computer's zone unless specified.
- Ask only for missing essentials. If a constraint cannot be represented, explain it and ask before substituting a different schedule.
- For a running total, use the initial value once, then the last result in the task chat. Apply the change exactly once per run and report the new value. For “start at 40 and add 3 every two hours” call

  `{"action":"create","title":"Add 3 to the running total","prompt":"Start at 40 on the first run. Otherwise take the last reported total in this chat. Add 3 once and report the new total.","frequency":"hourly","interval":2}`

- To change a task, `list` first, identify the taskId and send only the requested changes with `update`, `pause` or `resume`.
- A successful draft creates a confirmation card. Stop there. Tell the user to confirm it, without claiming the task is active or creating another draft.
