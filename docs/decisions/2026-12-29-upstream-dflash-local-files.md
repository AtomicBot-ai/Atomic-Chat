---
date: 2026-12-29
title: "Find local GGUF drafts for every upstream DFlash target"
---

# 2026-12-29 — Find local GGUF drafts for every upstream DFlash target

**Context** The upstream picker used generated filenames for Qwen, so a GGUF copied from Hugging Face could trigger a second download. The unsupported dialog maintained its own incomplete list. MLX uses a separate directory and safetensors resolver.

**Decision** Extend the [Muse discovery policy](2026-12-29-muse-llamacpp-dflash2.md) to all registered upstream targets. Build the picker and its help links from the available registry entries. Look for published names and earlier managed filenames in the model registration folder. Prefer a local Q8_0, another local quant, then the existing download default. A missing local selection requires a new choice. Keep the two previous community Q8_0 conversions for local reuse only.

**Consequences** Users can keep their existing files. New downloads use published names. Core checks size and SHA-256 before use. The selected model must still match the dialog at confirmation. A draft for an unregistered target cannot be inferred safely from a filename.

**Owner** team

[Registry](../../extensions/llamacpp-upstream-extension/src/dflashRegistry.ts) · [Picker](../../web-app/src/containers/dialogs/LlamacppDflashDraftDialog.tsx)
