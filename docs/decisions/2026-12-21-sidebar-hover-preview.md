---
date: 2026-12-21
title: "Preview a sidebar section without changing the route"
---

# 2026-12-21 — Preview a sidebar section without changing the route

- **Context** — Reading another section from the folded desktop rail must preserve the open conversation, its draft and the saved panel width.
- **Decision** — Keep the hovered section local to the sidebar. Pass its mode to history filters and destinations. Only an explicit navigation action changes the route. Reuse the panel for previews, compact overlays and docking. Commit the workspace width once per toggle and play sampled spring transforms through the Web Animations API.
- **Consequences** — A preview takes no layout space. Closed rows become inert before the exit finishes. Rapid reversals inherit the moving edge's velocity. Resize and reduced motion skip playback. Download progress subscribes independently of the conversation lists.
- **Owner** — team
- **Links** — [Prototype](https://github.com/AtomicBot-ai/atomic-chat-interface-prototype/tree/a59e62d8b8e175ea11ad965f212477da8cce6afa/web-app/src/components/left-sidebar), [compact windows](2026-10-22-fold-the-sidebar-over-the-page-when-the-window-is-narrow.md).
