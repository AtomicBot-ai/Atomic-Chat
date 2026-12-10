---
date: 2026-12-08
title: "Restore unanswered agent questions across launches"
---

# Restore unanswered agent questions across launches

Supersedes the in-memory sidebar status transport in [Share pending agent input with the sidebar](2026-12-08-share-pending-agent-input-with-the-sidebar.md).

The sidebar reads a per-task record from local storage at startup. Storage events synchronize windows. Separate keys let two tasks change independently. Deleting a task removes its record. A dismissed written question keeps its message timestamp so loading history respects the user's dismissal.

On opening a task, Pi checks the live session first. A replayed request receives its answer through the original RPC. If the process has ended, saved clarification choices can be answered in a new turn with the same task history. Permission requests require a live caller and are cleared when reconnection confirms the caller has gone.
