---
date: 2026-12-15
title: "Show SSD streaming for Maya weights in the Hub"
---

# Show SSD streaming for Maya weights in the Hub

A Maya model can read experts and Engram tables from storage during inference.
Its total shard size describes the download. The amount resident in RAM and
VRAM depends on cache settings, the context and the selected device.

Preserve the runtime on the Atomic Engine projection of a catalog variant.
For `maya-ds4`, show SSD streaming in the device column and quant picker.
This leaves the model visible and avoids a memory warning based solely on
file size. It does not certify that the device can run the model. Core still
checks the installed build, GPU and weights. Downloads still require the
full files on disk.

The same files selected through llama.cpp use the standard memory estimate.
Qwen4 retains its measured on-demand tensor accounting.

Owner: team

See [Maya load settings](2026-12-15-scope-maya-settings-to-deepseek-loads.md).
