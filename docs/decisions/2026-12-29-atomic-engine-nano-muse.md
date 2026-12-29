---
date: 2026-12-29
title: "Filter Nano and Muse weights before installing atomic-engine"
---

# 2026-12-29 — Filter Nano and Muse weights before installing atomic-engine

**Context** The r16 catalog has one file list per repository. Before installation, the core has no active build to check. Offering the whole list could start a large download for another platform.

**Decision** Filter the pinned files before grouping shards in the atomic-engine Hub view. Metal offers Nano IQ2_M and Muse Glimmer 1.5 IQ4_XS. The Windows and Linux CUDA 13 builds also accept Nano Q4_K_M and MXFP4_MOE as complete two-part sets, and use Muse GSQ-RCO-7460M-IQ2_XXS_XS. The core decides device and installed quant compatibility. Keep the general GGUF list and Simple recommendations independent.

**Compatibility** Keep adapter 5 entries in the optional `atomic-engine-v5-models` collection. Older clients keep reading their original collection. Recognize both `1_5` and `1.5` for the two Muse weights and both flat and nested ids for the three Nano weights. Retain the installed id for launch and removal. Reuse an active, paused or interrupted transfer under either spelling so switching Hub cards keeps its original task and partial file. Register new Nano downloads with flat ids because the registry stops descending when it finds a model.

**Chat defaults** Use greedy decoding for the five pinned atomic-engine profiles when sampling is untouched. A nonzero temperature or active penalty disables the greedy path. Preserve explicit sampling preferences. Nano requires reasoning, so map Off to low and expose low, high and max. During overflow recovery, send the partial response followed by a request-only user turn because the worker rejects an assistant prefill as the last message. If no recovery remains, save the visible reply as stopped. For measured atomic-engine windows, limit the implicit answer reserve to a quarter of the window so a 1,024-token session can accept its first prompt. An explicit output limit still takes precedence.

**Downloads** The standard provider checkbox defaults to on and controls transfers at load time. Write explicit edits with a single-key PATCH and mirror the result before completing a save. The migration baseline cannot distinguish a deliberate edit back to the original value from an unchanged preference after a CLI update. Acknowledging the mirrored revision updates the checkbox baseline so the next start respects a later CLI change. Verified local drafts remain usable. Pass the current proxy separately from saved model settings on each load. If its configuration cannot be read, skip the optional transfer for that load. Remember cancellation during session lookup and GPU preparation. Chat and the Local API Server restart the 35-minute load timer when draft bytes advance. This lets a slow transfer continue. If progress events stop, expiration requests cancellation in Core without waiting for confirmation.

**Data relocation** Muse needs its original filename and the registry needs `model.gguf`. The two paths must refer to the same file. Copy the first member of a hard-link group once and link subsequent members to that new copy. The same rule keeps shared drafts shared. When moving back to an old folder, relink an existing Muse name only if it still points to the old model. Check this before the move and again after staging the weights. A conflicting file blocks the move. If the destination cannot preserve these links, leave the old folder active. A failed move can leave a partial copy in the destination.

**Consequences** Update the platform selection and sampling profile list when the supported weight sets change. Both profiles are text-only without tool use. Only Nano exposes reasoning. The core handles Muse assets, draft verification and device eligibility.

**Owner** team

[Hub projection](../../web-app/src/services/models/hf-catalog.ts) · [Compatibility check](../../web-app/src/lib/hub-model-engines.ts) · [Settings](../../extensions/atomic-engine-extension/settings.json)
