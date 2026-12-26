---
date: 2026-12-18
title: "Use the llama.cpp sampler to turn off unconditional thinking"
---

# 2026-12-18 — Use the llama.cpp sampler to turn off unconditional thinking

- **Context** — Templates such as LFM2.5 open a thinking block without an enable switch. The composer previously forced Low and hid the dismiss action even when the user selected Off.
- **Decision** — For local llama.cpp models using the budget sampler with no template switch or effort argument, share the same Off capability across the composer, chat transport and Pi. Send a zero token budget and an empty budget message.
- **Consequences** — Dismissing Reasoning preserves the last enabled level. This relies on llama.cpp recognizing the thinking delimiters. Models that require native effort and engines without this sampler retain their existing minimum level.
- **Owner** — team
- **Links** — [Request fields](../../web-app/src/lib/reasoning-effort.ts), [llama.cpp server](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/server-common.cpp)
