---
date: 2026-12-10
title: "Use the reported local session window in Agent"
---

# 2026-12-10 — Use the reported local session window in Agent

The Agent provider gate omitted FastFlowLM even though its session gateway accepts tools for supported models. Several other local engines report the loaded window through the local API, but Pi only consulted that report for Strata and Atomic Engine. A configured or default window can overstate the context available to the running model.

Admit FastFlowLM and Strata through the same provider gate. Keep the model-level tool check. Read the routed model's effective context from the local API by model ID and owner for MLX and host or container runtimes with a context policy. Require it for FastFlowLM, Strata, and Atomic Engine. Keep the existing fallback for an engine that may omit its window. When the reported context is below Pi's minimum, preserve the draft and report the limit without restarting the model. Splash uses its binding endpoint and llama.cpp retains its context growth logic.

- **Owner** team
- **Links** [Agent startup](../../web-app/src/stores/pi-agent-store.ts), [local API window reader](../../web-app/src/services/pi-agent/tauri.ts)
