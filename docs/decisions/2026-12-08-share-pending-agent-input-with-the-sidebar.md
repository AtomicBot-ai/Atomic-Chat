---
date: 2026-12-08
title: "Share pending agent input with the sidebar"
---

# Share pending agent input with the sidebar

A task can ask for input while another chat is on screen. The Pi session tracks both RPC dialogs awaiting a human response and written clarification choices in the last assistant message. It publishes changes to a small per-thread store so sidebar rows can subscribe without loading the agent runtime. Open windows exchange these changes over a broadcast channel and request the current waiting tasks when they first subscribe.

Loading history can restore a written question and its badge. Desktop notifications use the existing visibility and permission checks and are triggered by a live request or the end of a turn that produced written choices. Paging through the choices and loading history are silent.
