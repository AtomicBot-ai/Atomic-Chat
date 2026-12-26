---
date: 2026-12-24
title: "Offer Flash Next through Strata on compatible CUDA PCs"
---

# 2026-12-24 — Offer Flash Next through Strata on compatible CUDA PCs

Simple setup can offer Qwen3.8 Flash Next as the third card on Windows and Linux x64 when the core identifies a compatible CUDA build. Keep Qwen4 and Muse Glimmer together when both are in the tier. Preserve an explicit selection if discovery completes late. Spark and N1X retain their own profiles.

The following nominal capacities are recommendation thresholds. They include headroom above the core's 6 GiB VRAM and 10 GiB RAM estimates for these four DFlash2 profiles.

| Dedicated VRAM | System RAM | Preferred Flash Next quant |
| --- | --- | --- |
| 8 GiB | 16 GiB | Q2_0 |
| 12 GiB | 24 GiB | IQ2_XS |
| 16 GiB | 32 GiB | IQ3_XXS |
| 24 GiB | 64 GiB | IQ3_S |

Prefer a compatible installed variant. For a new download, try the highest eligible row first and step down on a failed check. Before Strata is installed, reserve space for its archive, the source files, packed weights and 10 GiB for conversion and temporary files. Recheck with the core after installation. Keep the original cards when no recipe qualifies.

The catalog owns file revisions and the engine owns preparation. Simple setup passes the chosen descriptor to the existing hardware installer. Advanced keeps its full catalog and manual choices.

[Profile selection](../../web-app/src/lib/onboarding/flash-next.ts) · [Compatibility tests](../../web-app/src/lib/onboarding/__tests__/hardware-models.test.ts)

Owner · team
