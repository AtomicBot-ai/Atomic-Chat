---
date: 2026-12-24
title: "Keep Simple setup copy in the managed model catalog"
---

# 2026-12-24 — Keep Simple setup copy in the managed model catalog

Simple setup needs a short use case for each recommendation. Hub summaries can describe specific weights and change when the user switches editions.

Store localized labels and descriptions in the optional `collections.recommended.onboarding_cards` map. Use the existing card key across editions and hardware tiers. Give Strata its own key so its description cannot appear on the RTX Spark recipe for the same model.

The desktop reads the accepted catalog snapshot without another request. A missing or malformed entry falls back to bundled English copy and then to the original model detail. Legacy projections, download selection and hardware recipes remain unchanged.

Owned by the desktop team. See [local previews](../../DEVELOP.md#simple-setup-card-copy) and [the copy resolver](../../web-app/src/lib/onboarding/card-copy.ts).
