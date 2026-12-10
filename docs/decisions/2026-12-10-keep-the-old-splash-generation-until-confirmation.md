---
date: 2026-12-10
title: "Keep the old Splash generation available until confirmation"
---

# 2026-12-10 — Keep the old Splash generation available until confirmation

The desktop downloader prepares a new generation beside the registered
model. Core reserves the destination against writes while existing readers
can keep using the old generation. The app preserves the original
`model.yml` metadata and stages the verified paths and the source version.

The prepared candidate leaves the transfer waiting for confirmation.
The app compares the confirmed revision and dependency list with the
latest core preview. Core stops readers and records a decision. A commit
lets the desktop atomically replace `model.yml` and install the new
binding with its existing public ID. A rollback keeps the old records
and source files. A restart can pick up either recorded decision.

The current transaction handles one registry record and one matching
Splash variant. A source with another dependent variant needs a coordinated
plan for all of its dependents before replacement.

- **Owner** — Atomic Chat desktop
- **Implementation** — [Splash publication](../../src-tauri/src/core/atomic_core/splash_models.rs)
