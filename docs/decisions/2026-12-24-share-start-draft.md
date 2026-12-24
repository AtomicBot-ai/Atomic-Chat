---
date: 2026-12-24
title: "Share a draft between Chat and Agent before the first send"
---

# Share a draft between Chat and Agent before the first send

The two start routes mount separate editors. Switching the mode of an unsent
message should keep its text, selection and attachments within the same project.

Use the existing home or project prompt key in both editors. Keep the home
text in memory and retain the existing project persistence policy. Restore an
older Agent draft when its shared editor is empty. A separate in-memory
attachment slot per draft prevents an unrelated thread from claiming its files.

Keep workspace roots, packages, approval settings and Plan on the task key.
A direct round trip through Chat resumes the selected task folder. Starting a
fresh standalone task still resets access. Only the folder picker can select
a new directory. Examples edit the draft without submitting it.

Owner is the Atomic Chat team.

See [ChatInput](../../web-app/src/containers/ChatInput.tsx) and
[draft storage](2026-10-26-keep-unsent-drafts-across-a-relaunch.md).
