---
date: 2026-12-15
title: "Include the selected DeepSeek vision projector and keep DSpark optional"
---

# Include the selected DeepSeek vision projector and keep DSpark optional

The engine catalog lists weight shards separately from the vision projector
and speculative draft. A Maya card now includes its own projector from the
same pinned repository revision. The standard downloader already includes
that file in its disk estimate and installs it beside the model. A variant
without a matching projector still supports text.

Keep DSpark off by default and out of the download. It consumes about 8.5 GB
that could otherwise hold experts on the GPU. Measured throughput varied by
workload. An explicit setting can still use a compatible installed draft.
Other runtimes retain their existing file selection.

Owner: team
