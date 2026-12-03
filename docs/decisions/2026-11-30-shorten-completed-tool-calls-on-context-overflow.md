---
date: 2026-11-30
title: "Shorten completed tool calls on context overflow"
---

# Shorten completed tool calls on context overflow

A single user message can start several tool calls. On a 4096-token model, replaying a script and its output can exhaust the context before the assistant can report the result. Removing earlier user turns cannot help a first turn.

When a local request still overflows after history compaction or trimming, the transport tries excerpts of the completed calls' inputs and results. It keeps the call IDs, tool names, status and the beginning and end of large payloads. Each candidate must fit the measured window with room for the reply. The thread retains the full transcript.

The model can lose details from the middle of a long script or result. This fallback costs at most two more measurements and lets the model continue from the existing tool results. The error card offers history recovery only when an earlier user turn remains in the request.

Owner: team
