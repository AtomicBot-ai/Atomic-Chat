---
date: 2026-12-24
title: "Preserve motion across the Chat and Agent start routes"
---

# Preserve motion across the Chat and Agent start routes

Chat and Agent mount separate editors. CSS transitions lose their starting
positions when navigation removes the old editor.

The [composer switch](../../web-app/src/lib/pi/composer-switch.ts) carries the
current transforms, opacity and tool count alongside the existing selection
for one navigation. The destination animates from that frame, so a quick
reversal can continue mid-slide. Both modes reserve the same action row.
Hidden task actions are inert. Reduced motion skips the transition.

The [workspace](../../web-app/src/containers/AgentWorkspaceLayout.tsx) hides
Files and Preview when entering an Agent draft. Reopening Files restores
the validated tree. Existing tasks retain their own panel choices.

Owner is the Atomic Chat team.
