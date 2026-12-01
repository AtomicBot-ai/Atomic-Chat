---
date: 2026-12-01
title: "Defer desktop termination until owned processes stop"
---

# Defer desktop termination until owned processes stop

On a Dock quit, macOS sampled the main thread waiting for pi and core cleanup in Tao's applicationWillTerminate callback. The user-visible hang preceded a force quit and a second interrupt during llama-server's Metal teardown.

Desktop quit requests share one cleanup operation. On macOS the application delegate returns NSTerminateLater, allowing AppKit to keep servicing the main thread. Cleanup closes admission, releases pending model HTTP calls and waits for pi, the app-owned core and MCP servers before replying to AppKit. A Tauri restart retains its synchronous cleanup fallback.

Owner: team. [PR #441](https://github.com/AtomicBot-ai/Atomic-Chat/pull/441)
