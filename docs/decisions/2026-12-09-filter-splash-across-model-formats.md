---
date: 2026-12-09
title: Filter Splash across model formats
---

# 2026-12-09 — Filter Splash across model formats

- **Context:** The desktop Hub normally narrows to a file format when a user selects an engine. A single Splash provider can use GGUF, MLX, PrismML, and several safetensors packages from the shared model catalog.
- **Decision:** Preserve each repository card and its native formats. Attach the catalog's pinned Splash profiles to the card and keep the Splash format filter within the current app session. Use `provider=splash` for direct links and preserve the existing format parameter.
- **Consequences:** One card can retain its original quantizations and show Splash profiles from the same repository without duplicating search results. A third-party repository name can suggest a family for a compatibility check. Only the pinned plan and core checks can establish compatibility.
- **Owner:** team.
- **Links:** OpenSpec `add-splash-runtime`, design D2 and D6.
