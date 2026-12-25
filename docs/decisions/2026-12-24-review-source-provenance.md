---
date: 2026-12-24
title: "Check source provenance and preserve desktop contracts"
---

# Check source provenance and preserve desktop contracts

- **Context**
  The follow-up to [issue 523](https://github.com/AtomicBot-ai/Atomic-Chat/issues/523#issuecomment-8023689472)
  identified areas outside the first adapter review. A publisher name can appear
  in an accurate citation or model identifier. Blocking it misses code without that name.
- **Decision**
  Separate implementation from source comparison. Use the existing interfaces, product
  behavior and fixture tests as the specification for replacement code.
  - Compute the output dimensions on the model grid before allocating pixels to each margin.
    Scale the source once, extend the first and last pixel of each occupied row and
    copy the finished rows into the remaining margins. Reuse the canvas for the mask
    after encoding the expanded image. The temporary pixel buffer costs four bytes per output pixel.
  - Paint one transparent layer at source resolution. CSS controls how strongly the
    user sees the tint. Convert the alpha channel to a white-on-black PNG when a stroke
    ends. A second pointer cannot take over an active stroke.
  - Keep the Rust catalog decoder for fixture generation only. Match Core on UTF-8
    byte boundaries for tool IDs. Build a fresh JSON tree using an explicit work list,
    tracking which values are schemas so examples and defaults stay literal.
- **Consequences**
  This supersedes the documentation filter in the [candidate policy](2026-12-17-check-candidate-integrity.md).
  The checker looks for AGPL notices in source and known retired fragments. With a base
  revision it also flags new AGPL package declarations for review. Each fingerprint
  covers 128 lowercased bytes without whitespace, starting at an anchor. A matching anchor
  alone is allowed. Moving files or changing spacing keeps the check effective. Other edits
  can defeat it, so reviewers still need to check origin and distribution terms.
  Retain notices during review. This decision covers current source changes only.
- **Owner**
  Team.
- **Links**
  [Candidate checks](../../scripts/check_candidate.py),
  [Image editor](../../web-app/src/containers/images/ImageMaskCanvas.tsx),
  [Responses adapter](../../src-tauri/src/core/server/chat_to_responses_shim.rs).
