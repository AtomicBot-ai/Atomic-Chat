---
date: 2026-12-24
title: "Keep Agent turns and engine installs alive on Windows close"
---

# 2026-12-24 — Keep Agent turns and engine installs alive on Windows close

The Windows close handler already keeps streams and model downloads alive in
the tray. Pi can run tools or wait for approval without an HTTP stream. Setup
can also enter chat while Core is still installing the selected engine.

Count an active Pi turn, an outstanding approval or a busy session registry
as work when handling a close. Count synchronous Core update and install
requests until they return or are dropped. The close handler must stay
responsive during session startup. A concurrent registry operation may
therefore briefly cause an idle window to hide.

Idle windows and windows without a tray still quit. Explicit Quit still exits.
This only covers the lifetime of the control request. Jobs that continue in
Core after the response need separate progress tracking.

The desktop team owns this extension to the [Windows close policy](2026-11-04-close-the-windows-window-to-the-tray-while-busy.md).
The implementation lives in `src-tauri/src/core/setup.rs`, `pi_agent/mod.rs`
and `atomic_core/commands.rs`.
