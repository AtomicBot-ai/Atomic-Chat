---
date: 2026-12-29
title: "Reuse Muse Glimmer 1.5 DFlash2 drafts with upstream llama.cpp"
---

# 2026-12-29 — Reuse Muse Glimmer 1.5 DFlash2 drafts with upstream llama.cpp

**Context** A user with the Uncensored Q4_K_M weights and a local Q4_0 selector was sent to a Qwen draft list. The registry decided compatibility before inspecting the model folder. Muse needs a different speculative type from Qwen.

**Decision** Match the AtomicChat Muse Glimmer 1.5 30B and Uncensored targets, including the older 1_5 spelling. Require Core 0.26.10 or later and probe the selected upstream executable for the exact `draft-dflash2` token. Offer the pinned Q4_0 and Q8_0 selectors from the original checkpoint under their published names. Prefer an existing sibling, then Q8_0. Record the chosen relative path in `model.yml`. Core verifies its size and SHA-256 on load.

**Consequences** A manual copy needs no rename or second download. Verification reads the selected file on each enabled load. A damaged copy requires replacement before it can be used. The auxiliary catalog entry must ship with the Core and desktop changes. MLX, TurboQuant and atomic-engine use separate policies.

**Owner** team

[Registry](../../extensions/llamacpp-upstream-extension/src/dflashRegistry.ts) · [Uncensored compatibility](https://huggingface.co/AtomicChat/Muse-Glimmer-1.5-30B-Uncensored-GGUF#optional-dflash-2-drafter)
