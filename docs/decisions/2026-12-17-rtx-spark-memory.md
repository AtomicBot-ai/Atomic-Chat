---
date: 2026-12-17
title: "Use installed capacity for RTX Spark onboarding"
---

# 2026-12-17 — Use installed capacity for RTX Spark onboarding

- **Context** A 64 GiB RTX Spark N1X reports 32.2 GiB to Windows and 30.5 GiB to the GPU driver. A 40 GiB system memory cutoff excluded it.
- **Decision** Match the core’s Windows ARM64 Spark detection using the CPU or GPU name. Show installed memory when available. Choose the 48, 64 or 128 GiB recipe by installed capacity, falling back to visible RAM and the named GPU’s recipe thresholds. Use the resulting capacity only for the pinned offers.
- **Consequences** Spark onboarding and launch agree even with a GPU reservation. Ordinary model budgets still use OS-visible RAM. The previous Windows ARM64 NVIDIA rule remains available for unnamed adapters in older snapshots.
- **Owner** team
- **Links** [Implementation](../../web-app/src/lib/rtx-spark.ts) and [original recipe decision](2026-12-16-rtx-spark.md).
