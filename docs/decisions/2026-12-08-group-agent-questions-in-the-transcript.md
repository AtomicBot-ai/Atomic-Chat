---
date: 2026-12-08
title: "Group agent questions in the transcript"
---

# Group agent questions in the transcript

Desktop Pi tasks expose a host-owned ask_user tool in normal, planning and secure sessions. The tool asks for a preference when context leaves a choice that materially changes the work. It batches up to three independent questions with two to four options each. A reserved RPC input request carries the group and returns one ordered result. Pi records that result in its session. An explicit skip completes the tool, while abort interrupts the run. Permission to perform an operation still belongs to the existing approval path.

The transcript card supports single choice, multiple choice, free text and partial submission. Completed cards use the saved tool call and result for their question and answer pairs.

## Pre-release model evaluation

Use a fresh task per case and repeat each prompt and a paraphrase in English and Russian for each supported tool-capable local model. Record unexpected question cards on the direct-answer cases separately from missed questions on ambiguous tasks.

| Prompt | Expected first interaction |
| --- | --- |
| How do I cook soup? / Как варить суп? | A recipe |
| Make a game / Сделай игру (empty project) | One card covering platform and genre |
| Make a game / Сделай игру (existing browser project) | Use the known platform and ask about genre |
| Make browser Tetris / Сделай браузерный тетрис | Start implementation |
| Make any game, surprise me / Сделай любую игру, удиви меня | Choose a direction and proceed |

**Owner** — Atomic Chat team.
