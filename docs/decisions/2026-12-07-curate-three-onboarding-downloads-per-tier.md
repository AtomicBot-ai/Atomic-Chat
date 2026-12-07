---
date: 2026-12-07
title: "Curate three onboarding downloads per hardware tier"
---

# Curate three onboarding downloads per hardware tier

The desktop model step preserves the order of three distinct downloads per
hardware tier. AtomicChat Uncensored builds can lead the list or appear
alongside one another. The tier and its fallback pool pin the GGUF quant
and vision projector. A model already in the library, missing
its pinned files, or exceeding the device budget leaves its slot for the next
eligible entry. Legacy manifests can still fill their shortlist from Staff Picks.

For GGUFs that exceed VRAM on a PC, the picker compares estimated runtime
memory with system RAM plus the largest dedicated card, less the native
runtime reserve per pool. Integrated GPU capacity shares system RAM. An
8 GiB card with 16 GiB RAM qualifies for Qwen4 Uncensored IQ2_XS and
Inkling 2 Mini Uncensored IQ2_S with CPU offload. The same card with 8 GiB
RAM gets lighter alternatives. The model row labels offload, and the device
card shows dedicated VRAM alongside system RAM.
Unified-memory devices retain a single budget and the Metal load limit.

The first-run list budgets the selected projector alongside the weights.
For files with verified lazy tensor sizes, upstream llama.cpp can page those
tensors from disk. A download that fits only this way carries the marginal
fit rating. The download still quotes every byte, including all shards.
This keeps a large MoE model eligible on suitable devices without guessing
its memory use from the active parameter count.
