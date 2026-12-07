---
date: 2026-12-07
title: "Grade GGUF download options by resident weight size"
---

# Grade GGUF download options by resident weight size

A 24 GiB Mac showed the same amber badge for Qwen4 IQ2_XS and Q4_K_M. The Hub compared the entire download to memory first and capped variants that relied on paging at “Might fit”.

For a GGUF with measured on-demand tensors, apply the existing fit thresholds to the remaining weights plus the preferred vision projector. Weights using up to 70% of the device budget receive “Good fit”. The next band extends to the device budget and receives “Might fit”. The reserve gives the OS, context and runtime buffers some room. Actual memory use depends on context length and the engine's on-demand reads. The byte count beside the badge continues to show the full download.

A cached catalog can reuse a bundled tensor measurement when both file hash and length match. Files without a verified measurement use the download-size estimate.

This supersedes the grading rule in [Estimate GGUF memory from the tensors llama.cpp keeps resident](2026-12-04-estimate-gguf-resident-weights.md).

Owner: team
