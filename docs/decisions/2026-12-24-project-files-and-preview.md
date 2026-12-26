---
date: 2026-12-24
title: "Keep Project Files and preview state with the task"
---

# Keep Project Files and preview state with the task

**Context**

A narrow desktop window used to mount a separate viewer. Hiding the viewer
closed every tab. A folder picker can also finish after the active task or
working directory has changed.

**Decision**

Keep the conversation mounted and measure the space available to it. Files
and Preview share one column at 990 px and below. At 620 px and below that
column covers the conversation. Remember the active tab, hidden state and
folder expansion choices in the existing per-task session store. Validate
file references against both the current root ID and the native root path.

Use the configured working folder and the read-only planning mode for the
Agent label. Keep the project's private browser separate. These labels
describe application settings. Native reads and tool approvals still decide
whether an operation succeeds.

When an idle task recovers with a different working directory, update both its
Agent metadata and the tree. Drop the task's remembered tool approvals because
the same relative paths can now mean different files. Secure projects and
scheduled tasks retry their configured directory.

**Consequences**

Hiding a pane keeps tabs available. Returning to the tree lists its folders
again through the scoped reader. A replaced folder loses its tabs and
expansion choices. Changing the working directory can prompt for approval again.

**Owner** team

**Links** [Layout](../../web-app/src/containers/AgentWorkspaceLayout.tsx),
[session state](../../web-app/src/stores/workspace-preview-store.ts),
[recovery](../../web-app/src/containers/WorkspaceRecovery.tsx).
