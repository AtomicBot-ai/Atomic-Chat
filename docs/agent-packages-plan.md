# Pi packages in Agent Mode

## Catalog entry point

In both new and existing agent chats, Packages is the first section in the composer's Plugins menu. It starts collapsed. Its only action, Browse packages, opens the [Pi package catalog](https://pi.dev/packages) in the system browser. The section has no count until users can enable packages.

## In-app catalog and installation

Replace the external catalog action with an in-app catalog that preserves the originating chat and its draft. Search npm packages tagged `pi-package` by name and description. Show the source, exact version, and declared or discovered extensions, skills, prompt templates and themes. Identify executable code and explain its access to the agent process before installation. Show compatibility with the bundled Pi version and Atomic's RPC interface, including limitations for terminal UI and themes.

Offer **Install and enable in this chat**. Store the resolved version and its resources once in the Atomic Chat data profile. Expose search, list, install, update and remove through the desktop service. Report an installation error in the catalog and retain the working version if an update fails. Updates and removal are explicit catalog actions.

## Chat selection and runtime

List installed packages in the Packages section with a switch per package. Its badge counts the packages enabled for that chat. Store selection with the chat and carry a new draft's selection into its created thread. Installation in one chat leaves the package available for other chats to select.

At Pi startup, resolve the chat's selection to installed local resources. Keep the installation registry outside the per-thread profile, whose settings Atomic regenerates. Load compatible resources explicitly, include eligible package tools in the active tool list, and surface registered commands in the composer. Loading installed packages must work offline. If the agent is busy, apply selection, updates or removal on the next launch after the current response. Keep files needed by a running session until it finishes.

For Plan Mode and secure projects, allow only declarative resources compatible with the host's existing tool restrictions. Exclude executable extension entry points before loading any module, including when a package bundles both types.

## Acceptance checks

- Check menu ordering and agent-only visibility in a draft and an existing chat. Verify mouse and keyboard expansion keep the menu open and Browse packages invokes the system opener.
- Use fixture packages to verify search, exact-version installation, failed updates, and offline loading. Check a template command in the composer and a registered tool in the agent's active tools.
- Toggle a package in two chats independently, resume a chat, and apply a change requested during a response. Verify removal clears stale selections and subsequent launches omit removed resources.
- Run a mixed-resource fixture through the Plan Mode and secure-project resource selection paths. Verify executable code never loads there.

Package format and discovery follow the [Pi 1.7.0 package documentation](https://github.com/earendil-works/pi/blob/v1.7.0/packages/coding-agent/docs/packages.md).
