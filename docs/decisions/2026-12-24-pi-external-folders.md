---
date: 2026-12-24
title: "Show external folders used by Pi in Files"
---

# Show external folders used by Pi in Files

After Pi works outside the task workspace, the user needs a way to find the
files again. A successful read, write or edit reports the file's canonical
parent. A successful directory listing reports the directory itself.
Pi skips the workspace, drive roots, the home directory and its ancestors,
and common system, runtime and temporary locations.

The desktop app consumes live results in both Manual and Auto. It attaches
each new folder to the current task as View only and preserves existing
folder settings. This updates Files without changing tool approvals. Shell
commands, assistant text and restored history cannot add folders. A later
successful operation can show a previously removed folder again.

Owner is the Atomic Chat team.
