---
date: 2026-12-23
title: 'Stop the Local API Server after unloading its last model'
---

# 2026-12-23 — Stop the Local API Server after unloading its last model

- **Context**
  Unloading the chat model from the composer or system resources left the
  API port open even when the server had no model left to serve.
- **Decision**
  After a successful manual unload, stop the listener when the engines
  confirm no chat models remain, no cloud or helper model needs the listener,
  and no load or switch is underway. Refresh the Server tab in both directions
  and ignore a status reply if the server state changed during the check.
- **Consequences**
  Other models stay available. The next launch and manual Start retain the
  saved model and auto-start preferences. Temporary unloads during a switch
  keep their existing restart behavior.
- **Owner** Team
- **Links**
  [Server shutdown](2026-10-20-turn-the-served-models-off-with-the-server.md),
  [Manual unload](../../web-app/src/utils/switchModel.ts),
  [Server controls](../../web-app/src/hooks/useLocalApiServerControl.ts)
