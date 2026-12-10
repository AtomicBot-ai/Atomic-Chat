---
date: 2026-12-09
title: "Publish the first Splash model after core decides"
---

# 2026-12-09 — Publish the first Splash model after core decides

The desktop downloader owns model bytes and the legacy library record. Core owns the binding and authorizes changes to its sources. An early `model.yml` would let a legacy engine discover a model whose weights and draft had yet to pass preparation.

Tauri saves the pinned plan and core operation IDs in a transfer journal. It writes the model to the generation reserved by core and verifies that generation through Splash. It persists the confirmation permit before sending it so losing the response leaves enough information to recover. After core records a commit, Tauri links the complete registry record into place without replacing an occupied name. It reports success after core verifies the published record and applies the binding.

Resume reads the existing job plan and the core decision. The first owner operation uses the legacy provider library for GGUF and MLX, and uses an ordinary external binding for user-selected sources. A rollback leaves downloaded files available for inspection and releases the reservation.

- **Owner** — Atomic Chat desktop
- **Implementation** — [Splash model acquisition](../../src-tauri/src/core/atomic_core/splash_models.rs)
