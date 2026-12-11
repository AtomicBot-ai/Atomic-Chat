---
date: 2026-12-10
title: "Keep compatible installation choices visible under a Hub filter"
---

# 2026-12-10 — Keep compatible installation choices visible under a Hub filter

The Atomic Engine filter relabeled the conventional download choice. A Qwen4 card with llama.cpp, Atomic Engine and Splash therefore appeared to offer only two choices.

Use the filter to set the card's initial engine. List the compatible choices separately and keep the two llama.cpp providers under one choice because they share a GGUF download. The Atomic Engine choice uses its pinned weights. The llama.cpp choice uses the full repository's weights and memory estimate, including when the row came from the pinned Atomic Engine collection. The Splash choice uses its own package plan.

- **Owner** team
- **Links** [Hub model detail](../../web-app/src/containers/hub/ModelDetailPanel.tsx), [Catalog projection](../../web-app/src/services/models/hf-catalog.ts)
