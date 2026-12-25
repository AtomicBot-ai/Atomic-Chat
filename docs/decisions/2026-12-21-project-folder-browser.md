---
date: 2026-12-21
title: "Keep project browsing separate from agent access"
---

# Keep project browsing separate from agent access

The prototype lets a user browse a local folder from a project and its chats. Atomic Chat also has a working directory for new tasks and a collection of indexed documents. Selecting a folder for preview should leave both unchanged.

The desktop browser uses the existing Tauri workspace commands and preview tabs. It remembers the read-only root under `project-browser:<id>` in the persisted workspace store. Chat and task drafts use different keys, so sending a message cannot transfer the browser selection to a thread. Both project deletion paths forget the selection. Secure projects keep their existing folder policy and do not offer the independent picker.

Each expanded directory loads on demand. Switching folders discards its subtree and closes the old root's file tabs. The app can show a saved folder as unavailable if the user moves or removes it.

Owner is the Atomic Chat team.
