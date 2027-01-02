---
date: 2027-01-02
title: "Offer MAGI-2 Mini in Video when the local worker is configured"
---

# 2027-01-02 — Offer MAGI-2 Mini in Video when the local worker is configured

- **Context:** MAGI-2 Mini generates sound and video using a separately installed local worker. Its fixed profile and optional first frame need to work on a machine without a running diffusion server or connected provider.
- **Decision:** Show the Mini entry when Core advertises `magi2Mini`. Reuse the existing model picker and form with a reserved local target. Send the prompt, seed, dimensions and optional PNG through the video job API. Clear first-frame input when crossing between Mini and other targets.
- **Consequences:** Older cores keep their current UI. The form offers two orientations and hides unsupported controls. Gallery restore preserves the profile and prompts for the original PNG again. This path has no cloud provider configuration or automatic worker installation.
- **Owner:** team
- **Links:** [Local model](../../web-app/src/lib/video/magi2.ts), [request construction](../../web-app/src/hooks/useVideoGeneration.ts), [studio layout tests](../../web-app/src/containers/videos/VideoStudio.layout.test.tsx).
