---
date: 2027-01-02
title: "Set an assistant's output limit for atomic-engine"
---

# Set an assistant's output limit for atomic-engine

Before Core 0.26.12, Qwen4 chat could stop at 2,048 generated tokens when a
request omitted its limit. Reasoning consumes part of that budget. An assistant can also serve other
providers, and its sampling parameters go directly into local request bodies.

Store an optional positive integer in `assistant.atomic_engine_max_output_tokens`.
Chat and Pi use it only for atomic-engine. Clearing the field restores Auto.
With no other limit, chat lets Core use the remaining session window. Pi keeps
its own generation budget. Existing `parameters.max_output_tokens` still apply
when the field is empty.
Editing the limit leaves the assistant's sampling overrides unchanged.

The new setting caps generation. Chat keeps its existing history budget so a
limit chosen for a large model cannot force compaction on a smaller model.
Core and Pi cap each response to the space left after the prompt and tools.
The model may therefore return fewer tokens than requested.

Owner is the Atomic Chat team. See [issue #567](https://github.com/AtomicBot-ai/Atomic-Chat/issues/567).
