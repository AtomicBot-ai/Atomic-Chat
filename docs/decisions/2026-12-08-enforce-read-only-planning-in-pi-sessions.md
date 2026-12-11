---
date: 2026-12-08
title: "Enforce read-only planning in Pi sessions"
---

# Enforce read-only planning in Pi sessions

Agent tasks can alternate between discussing a plan and acting on it. The composer stores this choice per task. The native start request includes the mode so changing it reopens the existing transcript with the appropriate tools.

Pi restores tool selections from its transcript, so the extension reapplies the current host selection when a session opens. This restores the execution tools after the user accepts a plan.

During planning the host removes external connectors and project command execution. Pi receives an explicit list of read-only tools. The approval extension checks that list before handling any approval decision. Secure projects retain their host-provided document readers.

Pi marks successful planning replies in the transcript. A complete proposed plan in such a reply can be executed in the same task. Ordinary text, questions and interrupted replies have no execution action.

Owner: team
