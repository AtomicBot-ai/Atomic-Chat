---
date: 2026-12-16
title: "Let users open Atomic Chat during engine installation"
---

# 2026-12-16 — Let users open Atomic Chat during engine installation

- **Context** The model download already continues across routes. Installing the engine used to keep the user on the second setup screen.
- **Decision** Keep the selected engine operation in the onboarding store. Opening the app hands off navigation once. The existing download panel follows transfers. The installer verifies the engine and resolves the exact hardware model before the composer can use it.
- **Consequences** A queued first text message waits for that provider and model. Cancelling or editing it preserves the draft. A failed or interrupted installation offers a retry in the app. Restarting the process requires a retry and clears the in-memory message queue.
- **Owner** team
- **Links** [Engine installation](../../web-app/src/lib/onboarding/install-engine.ts) and [handoff](../../web-app/src/containers/onboarding/OnboardingRuntime.tsx)
