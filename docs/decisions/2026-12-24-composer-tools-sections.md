---
date: 2026-12-24
title: Separate Skills, Connectors and Packages in the composer
---

# Separate Skills, Connectors and Packages in the composer

The desktop Tools menu used to show four skills above the configured servers. A long list could hide connector settings, and the package catalog was visible even when the user was working with skills.

The [composer menu](../../web-app/src/containers/DropdownPlugins.tsx) now opens on a section list. Skills can insert a slash command. Connectors include both catalog integrations and custom MCP servers, with a gear for individual tools. Agent tasks also have Packages for installed bundles and their catalog. Each section has its own search and management action. The top-level search groups matches so users can still find an item without knowing its type.

The trigger total counts enabled entries across the visible sections. Each available connector counts once regardless of how many tools it exports. The tooltip breaks down that total. The [existing task and app scopes](2026-12-24-task-tools-and-skills.md) still govern switches and installation.

In an Agent task the connector switch is on only when at least one tool is usable. Switching a running connector off mutes it for that task. Starting a stopped server requires [app-wide confirmation](../../web-app/src/containers/dialogs/EnableTaskConnectorDialog.tsx) because the app shares one MCP process across tasks. Renewing a rejected OAuth session is a separate user action. A catalog match without a saved configuration opens setup.

Owner is the Atomic Chat team.
