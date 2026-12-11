---
date: 2026-12-10
title: "Show Splash package choices and readable model names"
---

# 2026-12-10 — Show Splash package choices and readable model names

The model picker used a registry folder and variant ID as its display name. A generated snapshot folder exposed a hash in the picker. In the Hub, a separate action hid additional files behind a second package-selection mode.

Use the saved installation name or source repository for display. Match presentation data against the installed binding's owner, variant, and fingerprint. Put quantization and the Loop adapter indicator under the model name. Selection and launch use the exact binding ID.

List ready packages and files that still need a snapshot check in the same Package menu. Keep the explicit snapshot check after a file is selected and before it can be installed.

- **Owner** team
- **Links** [Model name resolution](../../web-app/src/lib/model-display-name.ts), [Hub Splash options](../../web-app/src/containers/hub/SplashDownloadOptions.tsx)
