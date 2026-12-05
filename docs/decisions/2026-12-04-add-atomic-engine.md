---
date: 2026-12-04
title: "Add Atomic Engine as a local GGUF provider"
---

# Add Atomic Engine as a local GGUF provider

The Qwen4 GGUF card can launch its shared weights through Atomic Engine. The Hub derives eligibility from the catalog collection and asks core which installed quantizations the active release supports. Engine settings use the existing core build installer and update service. Chat, agent requests and model selection use the provider ID `atomic-engine`.

A host without a qualified release shows the pending state. Vision, tools and reasoning come from the installed build and quantization. New compatible engine builds can be offered by updating the configuration repository.

The Hub's **Run with Atomic Engine** action opens the engine's expanded settings row when installation is needed. With a supported local quantization and an installed engine, it opens a new chat bound to that quantization and starts the load there. The engine's Hub view omits llama.cpp drafter and LoRA actions. In Auto, the chat displays the context window recommended by core for the device until the running session reports its window.

The engine settings card shows the active window in Auto mode and the device recommendation before loading. Manual context and embedded drafter preferences take effect on the next load. Supported quantizations enable the embedded drafter by default.

Owner: team.

The engine filter includes GGUF repositories documented for the native worker. Discovery cards carry pinned downloads and model-specific verification notes. The separate release-qualified collection controls the launch action for Qwen4 and Qwen4 Uncensored. The r3 manifest pins Uncensored AD-IQ2_XS and AD-IQ3_S on Metal and CUDA.
