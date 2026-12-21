---
date: 2026-12-21
title: "Keep chat reading tools scoped to their conversation"
---

# 2026-12-21 — Keep chat reading tools scoped to their conversation

- **Context** Split view shows two transcripts. Only the active one owns the composer. Rendered Markdown can split a phrase across elements or repeat the same checklist label in several blocks.
- **Decision** Search the active transcript with DOM ranges and accept selections within a single message. Include a selected passage as Markdown in the submitted text. Save its source message ID and text in message metadata so the bubble can separate it from the question while the prefix still matches. Store only changed checkbox values locally per thread, keyed by message part, Markdown block and list item offset.
- **Consequences** The model and copied message receive the quote once. Editing away the prefix displays the edited text in full. Checkbox changes leave conversation history intact. Deleting a thread clears its marks. Temporary chats keep marks only while the checkboxes are mounted. Search covers rendered text and highlights up to 1,000 matches.
- **Owner** team
- **Links** [Split chats](2026-12-18-chat-tabs.md), [Search](../../web-app/src/lib/chat-find.ts), [Quotes](../../web-app/src/lib/quoted-reply.ts), [Task marks](../../web-app/src/lib/chat-task-marks.ts)
