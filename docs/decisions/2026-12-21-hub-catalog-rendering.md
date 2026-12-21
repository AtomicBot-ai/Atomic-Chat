---
date: 2026-12-21
title: "Virtualize the Models Hub table and defer search indexing"
---

# 2026-12-21 — Virtualize the Models Hub table and defer search indexing

- **Context** — Opening the text catalog mounted every model row and loaded or rebuilt the MiniSearch index even when browsing without a query.
- **Decision** — Keep sorting and filtering over the full catalog. Measure variable-height rows in the existing scroll container with TanStack Virtual. Keep the expanded card mounted so its engine and quantization choices survive scrolling. Use intersection measurements for metadata requests and paging. Configure search by catalog and index identity and hydrate the snapshot on the first non-empty query, rebuilding locally if necessary.
- **Consequences** — Browsing renders the viewport, a small margin and at most one extra card. Direct links use the model’s position in the full table. Catalog refreshes invalidate cached search results. The first query pays the indexing cost, and the Hub search covers rows outside the browser’s native find range.
- **Owner** — team
- **Links** — [Prototype](https://github.com/AtomicBot-ai/atomic-chat-interface-prototype/tree/a59e62d8b8e175ea11ad965f212477da8cce6afa/web-app/src/containers/hub), [table window](../../web-app/src/containers/hub/useHubTableWindow.ts), [search service](../../web-app/src/services/model-search.ts), [original table and paging](2026-10-20-list-hub-models-in-a-table-whose-rows-open-in-place.md).
