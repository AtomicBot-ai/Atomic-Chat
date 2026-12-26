---
date: 2026-12-18
title: "Keep DFlash2 out of Hub model choices"
---

# 2026-12-18 — Keep DFlash2 out of Hub model choices

- **Context** The Qwen4 RCO repository contains a separate draft GGUF. Its filename starts with `dflash2`, which the existing draft filter missed.
- **Decision** Use the catalog title for qualified Atomic Engine cards and recognize DFlash2 in the shared GGUF filter. Exclude the draft directory from MLX file lists.
- **Consequences** The catalog controls RCO placement. Opening the full repository also hides the draft, which cannot run alone.
- **Owner** team
- **Links** [Hub projection](../../web-app/src/services/models/hf-catalog.ts) and [GGUF filter](../../web-app/src/lib/models.ts).
