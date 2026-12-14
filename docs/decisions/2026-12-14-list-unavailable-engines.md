---
date: 2026-12-14
title: "List unavailable engines separately in Models Hub"
---

# 2026-12-14 — List unavailable engines separately in Models Hub

- **Context:** The engines page silently omitted engines unavailable on the host. Windows ARM64 also shipped an Atomic Engine extension without a working runtime.
- **Decision:** Show unsupported engines in a read-only group below the working engines. Use the existing engine catalog, platform restrictions, the core's host inventory and confirmed extension visibility checks. Omit the Atomic Engine package on Windows ARM64 and ignore old registrations, selections and build offers there.
- **Consequences:** Disabled and uninstalled engines keep their settings and installation controls. Pending hardware checks do not imply incompatibility. Existing files on disk are preserved. Windows x64 continues to ship Atomic Engine.
- **Owner:** team.
- **Links:** [Inference engines](../../web-app/src/containers/engines/InferenceEnginesOverview.tsx), [provider visibility](../../web-app/src/lib/provider-visibility.ts), [Windows ARM64 bundle](../../src-tauri/tauri.windows-arm64.conf.json).
