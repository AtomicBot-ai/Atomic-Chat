---
date: 2026-12-23
title: "Render structured file previews locally"
---

# 2026-12-23 — Render structured file previews locally

- **Context**  
  Chat and Agent share a viewer. Text extraction loses spreadsheet cell boundaries, slide order, embedded images and formatting.
- **Decision**  
  Reuse the desktop archive and workbook readers in a read-only command. Keep the existing workspace path validation. Send bounded data to the viewer, which builds React elements from selected document parts. Use the existing code and diagram renderers. Display SVG as an image. Show only saved notebook output and self-contained triangle geometry.
- **Consequences**  
  The viewer requires no additional runtime packages. Archive entries stay in memory and document references resolve inside the package. Office layouts are approximate and the viewer does not recalculate formulas. The external opener remains available for oversized files, unsupported features and exact layout.
- **Owner**  
  team
- **Links**  
  [Desktop reader](../../src-tauri/src/core/filesystem/preview.rs), [viewer](../../web-app/src/containers/AttachmentPreviewDialog.tsx), [fixtures](../../web-app/src/containers/filePreview/FilePreview.test.tsx)
