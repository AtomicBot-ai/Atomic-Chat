---
date: 2026-12-23
title: "Offer Simple setup and embed Models Hub in desktop onboarding"
---

# 2026-12-23 — Offer Simple setup and embed Models Hub in desktop onboarding

- **Context:** A first run required an engine decision even when a host only had one suitable build. Users who knew which file to use needed access to the full catalog.
- **Decision:** Default to up to three compatible model families from the existing recommendation configuration and select the quant and llama.cpp backend automatically. Open the full Hub in Advanced with its own local navigation, preserve the explicit file, and offer an engine picker only for multiple compatible engines.
- **Consequences:** Each mode retains its draft while mounted. The first confirmed action transfers ownership to the shared download runtime and opens the destination immediately. Retry can restart the chosen file if byte resume data is lost. Existing unfinished transfers retain the previous setup path. Changes to ordinary recommendation tiers can ship through the existing catalog. Device-specific built-in recommendations still require a desktop release.
- **Owner:** team.
- **Links:** [Setup screen](../../web-app/src/containers/onboarding/Onboarding.tsx), [engine selection](../../web-app/src/lib/onboarding/resolve-engines.ts), [Hub](../../web-app/src/routes/hub/index.tsx), [handoff tests](../../web-app/src/containers/onboarding/__tests__/DesktopSetup.test.tsx).
