---
date: 2026-12-04
title: "Keep pinned staff picks visible above the memory budget"
---

# Keep pinned staff picks visible above the memory budget

The Hub opens with its memory filter enabled. The smallest published Qwen4 35B A3B GGUF weighs 36.08 GB, so promoting it by rank alone would hide the release on smaller machines.

A negative staff-pick rank pins the model in the recommendations even when its weights exceed the device budget. Returning the rank to zero or higher restores ordinary memory filtering on the next catalog refresh. The model row and download flow use the measured size for fit and preflight checks.

Owner: team
