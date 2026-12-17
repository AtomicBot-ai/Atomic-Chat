---
date: 2026-09-10
title: "Generate images locally with stable-diffusion.cpp in its own Tauri plugin"
---

# 2026-09-10 — Generate images locally with stable-diffusion.cpp in its own Tauri plugin

- **Context:** Users asked for local image (and later video) generation
  (ATO-513, ATO-514). Atomic Chat needed one engine for CPU, Metal, CUDA,
  Vulkan and ROCm. Bundling a Python runtime with PyTorch and CUDA would
  add several gigabytes to the installer.
- **Decision:** Phase 1 generates images with `stable-diffusion.cpp` only, on
  every desktop platform (Metal / CUDA / Vulkan / ROCm / CPU prebuilts), driven
  by a new Rust plugin `tauri-plugin-atomic-diffusion` that spawns one resident
  `sd-server` per loaded model, submits jobs to its `/sdcpp/v1/*` API, parses
  step progress from the server's verbose stdout, and owns the gallery on disk.
  The web app talks to it through `services/diffusion/{types,default,tauri}.ts`,
  the same seam shape as voice input. The plugin holds exactly one session
  (`Option<DiffusionSession>`), not a map: one GPU, one selected model. A Python
  diffusers sidecar speaking the same job protocol is phase 1b (see the
  `capabilities.cancel_generating` field, which is what lets the client stay
  engine-agnostic).
- **Consequences:**
  - The diffusion session is deliberately invisible to every "what is loaded"
    surface of the chat engines (`performLoad` auto-unload, `getLoadedModels`,
    `/v1/models` on port 1337). Putting it into `AIEngine`/`EngineManager` would
    have made an image model selectable as a chat model. GPU arbitration is a
    separate, explicit step (see the arbiter record).
  - `AIEngine` is chat-shaped, and an extension is a `janhq-*.tgz` pre-install
    artefact; neither fits a job-based engine. No `MediaEngine` was added to
    `core/`.
  - Cancelling a *running* generation kills `sd-server`: the upstream job API
    can only cancel queued jobs (`cancel_generating = false`). The plugin keeps
    the spawn spec and respawns transparently on the next job, and the UI says
    the renderer is being stopped rather than pretending a soft cancel.
  - Readiness is `GET /v1/models` (the port binds only after the model is
    loaded), disambiguated by `GET /sdcpp/v1/capabilities`, which llama-server
    404s. The checks cannot establish which process owns the port, so a race
    remains if another process binds it first.
  - A ggml `unsupported op` abort is the only crash that is retried, once, on
    the CPU backend. OOM kills and real bugs surface as errors.
- **Owner:** `team`.
- **Links:**
  - `src-tauri/plugins/tauri-plugin-atomic-diffusion/`
  - `web-app/src/services/diffusion/types.ts` — the contract
  - [Later changes to the request adapters](2026-12-16-replace-chatgpt-request-adaptation.md)
  - Plan: image → video phasing, ATO-513 / ATO-514
