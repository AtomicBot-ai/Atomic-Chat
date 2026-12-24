---
date: 2026-12-23
title: "Open Agent file links in the workspace viewer"
---

# 2026-12-23 — Open Agent file links in the workspace viewer

- **Context**  
  The file tree opens a scoped preview tab. The older message link handler sends an absolute path to the operating system. Pi replies also use ordinary Markdown and often mention a filename without a link.
- **Decision**  
  Ask the Agent to use descriptive Markdown links. Resolve relative paths against the task folder and absolute paths against its attached roots. Use the same scoped reader and tab identity as the file tree. Infer links only for unambiguous mentions from completed file tools in the displayed response.
- **Consequences**  
  A file link cannot grant access to another folder. Unavailable paths stay inert and the viewer handles missing files. Opening a file externally takes a separate action in the preview. Chat retains its existing link behavior.
- **Owner**  
  team
- **Links**  
  [Agent file links](../../web-app/src/lib/pi/file-links.ts), [preview integration tests](../../web-app/src/containers/__tests__/MessageItem.agentFiles.test.tsx)
