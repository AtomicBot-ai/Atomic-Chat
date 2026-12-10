---
date: 2026-12-10
title: "Switch compatible Splash bindings together"
---

# 2026-12-10 — Switch compatible Splash bindings together

Several Splash variants can read one registered generation. Switching just
one binding would leave the others pointing at the old inputs. Downloading
every variant again would duplicate the shared target files.

Core derives the dependent preparation descriptors from the verified primary
candidate and the installed bindings. Dependencies in the same model
registry may reuse the new target files when the old pins and target layout
match. Each candidate keeps its own binding identity, draft, adapter and
input mode. The fork and upstream llama.cpp providers share a registry and
retain their distinct owner keys.

Tauri journals each preparation request and its operation ID. It stages the
complete set under one reservation and presents all affected variants for
confirmation. Core persists the binding changes together after the app
publishes the one legacy model record. A refusal leaves the old files and
bindings available.

Sources owned by another library or dependencies with a different target
layout require an explicit plan before replacement.

Supersedes the single-binding limit in
[Keep the old Splash generation available until confirmation](2026-12-10-keep-the-old-splash-generation-until-confirmation.md).

- **Owner** — Atomic Chat desktop
- **Implementation** — [Dependent preparations](../../src-tauri/src/core/atomic_core/splash_models.rs)
