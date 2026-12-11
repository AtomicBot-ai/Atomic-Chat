---
date: 2026-12-10
title: "Replay Splash preparation and recover local paths"
---

# 2026-12-10 — Replay Splash preparation and recover local paths

- **Context:** A missing response to the prepare request can hide an accepted operation. A moved external source can also leave an installed binding without its files.
- **Decision:** Downloads and the Hub use the same persistent job UUID. Save the complete prepare request before sending it so the same ID and arguments can recover the operation after a disconnect. A cancelled preparation keeps its files and draft hold until the user retries or discards them. Cleanup of a discarded managed generation requires a finished rollback and the core filesystem lease. It removes only the target and vision files named by the job and their downloader sidecars.
- **Consequences:** Retrying can start a new preparation with the saved pins and without returning to transfer. A retained managed generation remains reserved until retry or discard. When a cleanup lease is refused, the files remain intact. For a moved external target, preparation verifies the original pins at the selected folder and preserves the exact launch ID.
- **Owner:** team
- **Links:** [Splash desktop development](../../DEVELOP.md#splash-desktop-development)
