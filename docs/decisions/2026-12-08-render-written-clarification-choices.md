---
date: 2026-12-08
title: "Render written clarification choices in settled tasks"
---

# Render written clarification choices in settled tasks

LFM2.5 returned a Markdown questionnaire with parenthesized choices even though its task profile enabled ask_user. The model had already finished its turn, so there was no pending RPC request to answer.

The agent transcript can project explicit written clarification requests in the latest settled assistant reply into the existing question card. The fallback recognizes English and Russian requests with inline options, retains unmatched prose and submits the user's choices as a normal follow-up. The saved assistant reply stays intact. A live ask_user request continues through the Pi RPC path.

**Owner** — Atomic Chat team.
