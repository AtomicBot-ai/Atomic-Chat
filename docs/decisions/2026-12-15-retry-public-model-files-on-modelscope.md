---
date: 2026-12-15
title: "Retry identical public model files on ModelScope"
---

# 2026-12-15 — Retry identical public model files on ModelScope

**Context**
Regional connectivity failures can block both Hugging Face metadata and the
download itself during onboarding or a Hub install. A repository name alone
cannot identify the selected quant, shard, projector or tokenizer.

**Decision**
Keep the Hugging Face commit, file path, size and SHA-256 as the identity of
each file. Use catalog metadata for the exact selection when available. Try
Hugging Face first, then retry eligible public transfers on ModelScope at a
verified file revision. Without a catalog mirror pin, check the same public
repository and require matching metadata before requesting bytes. Verify the
completed file against the original digest. Never send Hugging Face credentials
to the mirror. Exclude Uncensored, abliterated, private and gated sources.

**Consequences**
Resuming a transfer preserves partial data across hosts. A missing mirror or a
hash mismatch leaves the selected model unchanged and surfaces an error.
Unpinned requests and incomplete file trees can still require Hugging Face
metadata. Catalog updates can extend coverage without changing source URLs.

**Owner** team

**Links** [Plan preparation](../../core/src/browser/modelDownloads.ts),
[native transport](../../src-tauri/src/core/downloads/modelscope.rs)
