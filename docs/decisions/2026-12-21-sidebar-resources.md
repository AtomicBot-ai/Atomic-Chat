---
date: 2026-12-21
title: "Measure local model processes from the desktop session mirror"
---

# 2026-12-21 — Measure local model processes from the desktop session mirror

- **Context** — The sidebar needs system usage and a way to unload one local model. A model's download size cannot tell the user how much RAM its running process occupies.
- **Decision** — Reuse the hardware service for RAM and CPU every five seconds, or every second with details open. Pause on hidden documents. Use GPU identities from the core, including the SoC name on Apple silicon. A warning requires at least ten seconds at 95% RAM use and clears below 90%. Stopping the server always requires an explicit action.
- **Process memory** — Only the open panel requests process readings. Rust chooses host PIDs from the core session mirror, measures each PID once on a blocking worker, and checks session identity again before returning the readings. The webview receives model and provider names with the measurements. macOS reports physical footprint and resident bytes. Other desktop systems report resident bytes.
- **Consequences** — A shared process is labeled with its total. Missing measurements show a dash. Readings stay in memory. Engine queries run when the list opens or model state changes, independently of the usage timer. The existing user unload action preserves model files and unrelated selections.
- **Owner** — team
- **Links** — [Sidebar](../../web-app/src/components/left-sidebar/ResourceStatus.tsx), [session readings](../../src-tauri/src/core/sessions/memory.rs), [explicit unload](2026-09-17-unload-clears-model-selection.md).
