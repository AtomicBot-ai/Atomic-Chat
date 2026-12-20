---
date: 2026-12-20
title: "Bound recent history for local sessions"
---

# 2026-12-20 — Bound recent history for local sessions

- **Context:** Keeping 20,000 recent tokens after summarization can leave little space for tools and replies in a 32,768-token window.
- **Decision:** Reserve a quarter of the window up to 16,384 tokens and keep one eighth verbatim up to 20,000. Apply the settings when generating a local profile.
- **Consequences:** Earlier details may be summarized. An isolated 18-turn RPC fixture with synthetic usage triggered two compactions instead of eleven. This does not measure answer quality.
- **Owner:** @asnwXLR8
- **Links:** [Profile generation](../../src-tauri/src/core/pi_agent/profile.rs)
