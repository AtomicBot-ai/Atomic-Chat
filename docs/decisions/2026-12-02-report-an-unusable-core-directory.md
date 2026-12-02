---
date: 2026-12-02
title: "Report an unusable core directory before spawning"
---

# 2026-12-02 — Report an unusable core directory before spawning

## Context

The desktop launcher tried to create the directory that holds the instance lock and the start log. It discarded directory creation errors, redirected stderr to null, and started a child that could only fail at the same directory. CORE-EF reached this path with an access error on macOS.

## Decision

Return the folder path and OS error through the existing startup error before spawning the child. Failure to open the optional log after creating the directory still allows startup.

## Consequences

The app has the local path and reason for the failure. The selected data folder and its permissions are controlled by the user or the operating system. The app can try again after the folder becomes accessible.

Team owns this decision. See [CORE-EF](https://atomic-chat.sentry.io/issues/7871924929/) and [the launcher](../../src-tauri/src/core/atomic_core/launch.rs).
