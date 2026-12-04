---
date: 2026-12-04
title: "Estimate GGUF memory from the tensors llama.cpp keeps resident"
---

# Estimate GGUF memory from the tensors llama.cpp keeps resident

Qwen4 GGUF files contain a per-layer token embedding table. Upstream llama.cpp b12973 reads rows of this table on demand in its default lazy mode. The full file size can therefore exceed the device budget even when inference is possible.

The Hub uses the pinned catalog's verified lazy tensor bytes for each shard. It adds the other weights and the selected projector to estimate resident weight memory. A quant that needs on-demand reads to fit receives “Might fit”. The context, working buffers and file cache add memory at runtime. Active parameter counts describe computation per token and cannot establish this estimate.

The memory filter can choose a smaller eligible quant. The download panel always quotes the full transfer size. Files without on-demand metadata keep the existing size estimate.

Owner: team
