---
date: 2026-12-02
title: "Rate-limit repeated cold starts of the app core"
---

# 2026-12-02 — Rate-limit repeated cold starts of the app core

## Context

The desktop supervisor previously applied launch backoff only after a successful attachment. When the child process exited before it published a ready endpoint, another request could immediately start the core again. In CORE-D0, the child failed while parsing invalid settings JSON and the same Linux installation reported a failed launch about every 21 seconds.

## Decision

Track whether the supervisor has attempted a launch separately from whether it has attached. The first cold launch starts immediately. Later launches use the existing 1, 5 and 15 second backoff and the existing cap of three retries in a rolling five-minute window. Command resolution errors leave the launch budget available.

## Consequences

Repeated requests can no longer start an unlimited number of children that fail before attachment. The cooldown can delay recovery when a startup condition is corrected during that window. Once an attempt ages out, a subsequent request can try again. A successful attachment remains the signal for recognizing an existing core owned by this app session.

Team owns this decision. See [CORE-D0](https://atomic-chat.sentry.io/issues/7854618234/) and [the supervisor](../../src-tauri/src/core/atomic_core/supervisor.rs).
