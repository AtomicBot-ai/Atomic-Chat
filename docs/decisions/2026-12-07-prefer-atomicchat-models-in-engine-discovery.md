---
date: 2026-12-07
title: "Prefer compatible AtomicChat builds in engine discovery"
---

# Prefer compatible AtomicChat builds in engine discovery

For onboarding, recommendations and engine filters, prefer AtomicChat releases of the same checkpoint, format and required capabilities. Keep explicit source selections and in-progress downloads on their original revisions.

The Atomic Engine filter uses the shipped worker's catalog. For `atomic-v0.1.66-r3`, base Qwen4 exposes its three release-qualified weights and Uncensored exposes its two. For the other 14 families, the source of the 47 choices is `family_models()` for entries with `engine == "poly"` in the [pinned installer](https://github.com/AtomicBot-ai/atomic-engine/blob/07836f6bde09c054664496b3329fd4060ac64f63/terminal/setup.py). Qwen3.8 uses the separate Strata engine. The atomic engine discovery collection pins each shard by revision, size and digest. Inkling's newer commit exposes the same mainline bytes with a downloadable `.gguf` suffix. LiquidAI's newer commit retains the original QAD-Q4_0 digest.

The loader accepts custom GGUFs subject to architecture, complete tensor data and compatible expert layouts. For example, it refuses differently typed gate and up matrices for the same routed expert layer. A quant name alone gives insufficient evidence for substituting a file.

| AtomicChat substitute | Reference from the native catalog | Header comparison |
| --- | --- | --- |
| LFM2.5 24B A2B AD-Q8_0 | Unsloth Q8_0 | All 428 tensor names and shapes match. The embedding uses F16. |
| Flint AD-Q8_0 | Unsloth Q8_0 | All 779 tensor names and shapes match. The embedding and output use F16, and 47 router tensors use F32. |

Both files retain the reference expert types, architecture parameters, token vocabulary and merges. Their embedding and router differences use the [worker's conversion and upload paths](https://github.com/AtomicBot-ai/atomic-engine/blob/07836f6bde09c054664496b3329fd4060ac64f63/engine/src/poly/engine.cpp). The tensor byte ranges fit the published file sizes. The comparisons establish loader compatibility by inspection. Generation measurements for the Unsloth files apply only to those files. In the reviewed MiniCPM Q6_K file, block-count and draft-layer metadata differ. In the reviewed Gemma Q3_K_M and Q4_K_M files, expert types and tokenizer metadata differ. The catalog retains the original sources for those choices.

A discovery entry enables downloading. Launch through Atomic Chat also requires a matching release entry and core adapter for the model. The panel shows download-only status for weights that lack that launch path.
