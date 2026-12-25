---
date: 2026-12-21
title: "Share settings forms across navigation sections"
---

# 2026-12-21 — Share settings forms across navigation sections

- **Context** — Settings brings together preferences, model and server configuration, and the system monitor. Existing links open some of these pages from other sections or in a separate window.
- **Decision** — Render the active route in a shared Settings workspace. Links from Settings add `?section=settings` to shared routes. The sidebar and search use one catalog of available pages and translated field labels. Search never reads form values.
- **Consequences** — Existing links keep their original navigation. Searching keeps the current form mounted and preserves its draft. Changing category unmounts the previous form, so inactive pages stop polling and unsaved component state ends with the route.
- **Owner** — team
- **Links** — [Prototype](https://github.com/AtomicBot-ai/atomic-chat-interface-prototype/tree/a59e62d8b8e175ea11ad965f212477da8cce6afa/web-app/src/containers/SettingsWorkspace.tsx), [workspace](../../web-app/src/containers/SettingsWorkspace.tsx), [catalog](../../web-app/src/lib/settings-catalog.ts).
