---
date: 2026-12-10
title: "Use the running Splash session for Agent"
---

# 2026-12-10 — Use the running Splash session for Agent

The Agent provider gate excluded Splash even when the running session supported tools. The provider inventory can cache capabilities from before startup, and multiple Splash bindings can share the same public model ID.

Allow Splash through the local provider gate. Before starting Pi, read tools, reasoning, vision, and the effective context from the running session by exact launch ID. Apply Pi's minimum context requirement to the measured window. The user can retry with a larger context when the effective window is too small.

- **Owner** team
- **Links** [Agent startup](../../web-app/src/stores/pi-agent-store.ts), [provider gate](../../web-app/src/lib/agent-provider.ts)
