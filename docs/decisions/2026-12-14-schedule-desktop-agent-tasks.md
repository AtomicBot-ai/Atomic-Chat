---
date: 2026-12-14
title: "Schedule desktop agent tasks locally"
---

# 2026-12-14 — Schedule desktop agent tasks locally

- **Context**
  Users need one place to manage future agent work from both Chat and Agent. A schedule must survive the end of the conversation, sleep and application restarts. The [pi-schedule-prompt](https://pi.dev/packages/pi-schedule-prompt) workflow inspired the chat interaction. Atomic Chat already owns thread storage, model selection, permissions and the Pi host.
- **Decision**
  The desktop shell owns a versioned, atomically replaced file in the profile at `pi-agent/scheduled-tasks.json`. A native timer checks deadlines every 30 seconds. The editor and the timer use the same Rust calendar with IANA zones from `chrono-tz`. Hourly intervals measure elapsed hours. Calendar recurrences skip missing local times, choose the earlier repeated time and clamp month ends relative to the original date.

  The main window waits for startup and an idle model before claiming one run at a time. It uses the existing Pi host with a pinned provider and model, a dedicated task conversation by default, and an optional fresh conversation per run. Scheduled sessions omit third-party Pi packages and the scheduling tool. Ordinary Chat and Agent can list schedules in the current project and propose changes. Only a user action on the card or in the editor applies a change. The tool returns an opaque receipt for a proposal. The webview retains up to 50 pending drafts locally. Confirmed receipts survive deletion to prevent replay.
  Explicit requests to create hourly tasks or timed daily and weekday tasks in Russian and English can produce a card directly. This avoids dependence on a model choosing the right tool for a complete request. The desktop transcript retains these local turns across Pi history refreshes. More complex requests go through the model with the same scheduling tool. An hourly interval without a specified start uses the current local minute as its anchor.
- **Consequences**
  The app must be running, including when hidden in the tray. Explicit quit and system sleep suspend execution. On return, only the latest missed occurrence within seven days is eligible. Claiming precedes submission, so a crash can interrupt a run without automatically repeating its side effects. Each task retains 100 recent run records. Deleting a schedule leaves its chats intact. Manual approvals can block the queue until answered. Local scheduling still uses the selected provider, which may be remote.
- **Owner** — team
- **Links** — [Native scheduler](../../src-tauri/src/core/scheduled_tasks/mod.rs), [dispatcher](../../web-app/src/lib/scheduled/runner.ts), [approval defaults](2026-12-14-default-new-chats-to-auto.md)
