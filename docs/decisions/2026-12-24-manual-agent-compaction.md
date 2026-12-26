---
date: 2026-12-24
title: "Allow manual compaction of short Agent tasks"
---

# 2026-12-24 — Allow manual compaction of short Agent tasks

## Context

Pi normally keeps 20,000 recent tokens. Applying this limit to the Agent context menu blocked explicit requests on shorter tasks. The menu also assumed the task still had a running Pi process.

## Decision

The button and `/compact` resume the saved session through the same startup path. The manual profile sets `keepRecentTokens` to one. Pi cuts at a message boundary, keeping the latest reply intact and summarizing earlier material. Pi decides whether any history can be summarized.

## Consequences

The next ordinary prompt restores Pi's default automatic retention. This can require a process restart. Pi stores the summary in the task session, preserving the original transcript. A summary can be longer than a very short exchange. The usage indicator waits for a new model reading after compaction.

This supersedes only the manual threshold in [Use the chat run settings for pi tasks](2026-11-27-use-chat-run-settings-for-pi-tasks.md).

Owner is the Atomic Chat team.
