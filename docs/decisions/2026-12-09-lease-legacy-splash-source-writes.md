---
date: 2026-12-09
title: "Hold a core lease for legacy writes to Splash sources"
---

# 2026-12-09 — Hold a core lease for legacy writes to Splash sources

The llama.cpp, Prism and MLX extensions change files through Tauri. Strata also has native source transactions. A separate preflight could approve a filesystem action and then lose the race to a Splash preparation or ownership operation.

The macOS host acquires a lease from core for the affected paths and holds it until its writes and cleanup have drained. A move covers both names. A delete that includes several paths acquires the set before changing any of them. Core rejects overlaps with active Splash maintenance and bindings, including aliases and owner records. Old app paths surface the refusal with the library intact. The person can confirm detaching the exact variant in the Hub before changing its source.

The core journal retains leases across a core restart while the native executor is alive. An older core can continue to serve a profile that has no saved Splash state. If the profile has a Splash journal and the lease route is missing, the host requires a core with the source protection.

- **Owner** — Atomic Chat desktop
- **Implementation** — [Host lease](../../src-tauri/src/core/atomic_core/splash_write.rs)
