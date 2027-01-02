---
date: 2026-12-22
title: "Open links with the host environment in the AppImage"
---

# 2026-12-22 — Open links with the host environment in the AppImage

- **Context:** On the Linux AppImage, clicking a link in a chat message did nothing and logged nothing (#488), also from an extracted `AppRun`. `tauri-plugin-opener` 2.5.3 starts `xdg-open` detached, with the app's environment and its output discarded. AppRun points that environment at the bundle's libraries and can put a bundled `xdg-open` first on `PATH`, so the browser can fail to start while the command still returns `Ok`. `process_env.rs` already cleaned this environment for other host programs, but not for the opener.
- **Decision:** Inside the AppImage, start `xdg-open` (then `gio open`) ourselves with the AppImage variables removed and `PATH` entries under `APPDIR` dropped. `core/host_opener.rs` holds this. The opener service, a Linux-only document listener for message links, and the browser sign-in flows use it. Everywhere else it calls the plugin.
- **Consequences:** A launcher that exits with an error now leaves a warning in `app.log`, without the URL. `open_external_url` repeats the plugin's default scheme allowlist (`http`, `https`, `mailto`, `tel`), so a new scheme has to be added there. New code should open links through the opener service or `host_opener::open_url`, not `openUrl` from the plugin. Buttons that still import `openUrl` directly keep the old behaviour.
- **Owner:** team.
- **Links:** #488, `src-tauri/src/core/host_opener.rs`, `src-tauri/src/core/process_env.rs`, `web-app/src/lib/external-links.ts`, [tauri-apps/tauri#6172](https://github.com/tauri-apps/tauri/issues/6172).
