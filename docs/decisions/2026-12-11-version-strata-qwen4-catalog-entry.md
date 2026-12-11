---
date: 2026-12-11
title: "Version the Qwen4 catalog entry for CUDA support"
---

# 2026-12-11 — Version the Qwen4 catalog entry for CUDA support

SDK 0.25.4 validates every entry with the `strata-qwen4` kind and only accepts a Metal target. A CUDA entry with that kind would cause older readers to reject the whole catalog.

The shared catalog uses `strata-qwen4-v2` and `strata-qwen4-v2-models` for Qwen4 across Metal and CUDA 13. Older readers skip the new kind. The Hub maps it to the SDK 0.25.5 Qwen4 collection and uses the SDK's descriptor validation. The native Core checks device compatibility, build version and resource requirements before installation and launch.

The registry can add variants using the existing Qwen4 preparation profile and pinned file plans. New profiles and backend targets need support in Core before the registry can use them.
