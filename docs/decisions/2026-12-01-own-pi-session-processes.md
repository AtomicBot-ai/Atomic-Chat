---
date: 2026-12-01
title: Own processes for the lifetime of a pi session
---

# Own processes for the lifetime of a pi session

A desktop task can start background commands that outlive their shell. The pi 1.6 Unix Bash tool creates a separate process group per invocation. Terminating the RPC process group alone leaves those commands running.

On Unix, the desktop owns the RPC process group and the writer for a session FIFO. Each tool shell starts a guard in its own group. Closing the writer wakes those guards on session teardown or host exit. A guard checks for remaining group members after the shell exits so a background command can keep running between turns. On Windows, the desktop assigns pi to a kill-on-close Job Object before dispatching any RPC tools.

A session signals cancellation to its host-side commands and waits for their execution tasks to finish cleanup. The composer tracks unsent prompts separately so Stop during model preparation can discard just that submission.

Owner is the Atomic Chat team. [PR #441](https://github.com/AtomicBot-ai/Atomic-Chat/pull/441)
