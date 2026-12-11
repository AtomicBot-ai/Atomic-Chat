---
date: 2026-12-11
title: "Recover PDF extractor panics in release builds"
---

# Recover PDF extractor panics in release builds

The PDF extractor panics when it encounters a DeviceN color space. The plugin catches parser panics, but the release panic strategy terminated the process before the handler ran.

Use unwind in the Rust release profile. The attachment parser can then try the existing pdftotext converter or report an attachment error. Panic hooks still run and release binaries carry unwind tables.

[Issue #486](https://github.com/AtomicBot-ai/Atomic-Chat/issues/486)
