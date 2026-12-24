---
date: 2026-12-24
title: "Keep desktop window preferences in the main session"
---

# 2026-12-24 — Keep desktop window preferences in the main session

- **Context** — The review prototype uses an AppKit bridge and simulated services. Atomic Chat Desktop owns its windows, tray and shutdown sequence in Tauri.
- **Decision** — Store appearance and close preferences in interface settings v2. Migrate the four existing size labels to 14, 16, 18 and 20 px. The app uses its bundled icon. The main window arms quit confirmation while the API server runs. A quit question vetoes the original exit before shutdown begins, including Dock requests. Approval stops the server and enters the existing cleanup path. Hiding a window keeps the server alive and can clear the open tabs independently.
- **Consequences** — Keeping tabs and asking before stopping a running server are on by default. Restart and error exits bypass confirmation. Secondary windows cannot change the exit policy. The Vite document at `/design-system.html` uses temporary storage and stays outside the desktop entry point.
- **Owner** — team
- **Links** — [Desktop session](../../web-app/src/containers/DesktopWindowSession.tsx), [Tauri exit policy](../../src-tauri/src/shutdown/window.rs), [prototype](https://github.com/AtomicBot-ai/atomic-chat-interface-prototype/tree/ee88e549)
