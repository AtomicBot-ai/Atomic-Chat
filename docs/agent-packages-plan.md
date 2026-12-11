# Pi packages in Agent Mode

## Desktop catalog

Settings → Workspace → Agent packages opens the catalog. From an agent composer, Plugins → Packages → Browse packages opens the same page with the originating draft or thread. The eight popular packages are ranked by monthly npm downloads. Search covers names and descriptions throughout the index. All packages and search results load in batches of 50.

The catalog consumes the validated daily snapshot from atomic-chat-conf and caches it locally. A first visit offline offers a retry. The Installed tab reads the profile independently of the catalog. Initial rollout can read the pinned published snapshot until the daily workflow lands on main. [Index publisher](https://github.com/AtomicBot-ai/atomic-chat-conf/pull/74).

## Installation and activation

Details show the exact version, npm source and declared resources. For convention-based packages the installer inspects the downloaded files. Install from settings to add a package to the local profile, or install and enable it for the originating chat. Use Installed to remove a version or review an available update.

The desktop installer invokes the bundled Pi CLI and stages an exact public npm version before switching the registry. Installed packages are enabled by default. Each chat can disable a package independently. Updates keep that choice. The agent resolves chat selections at launch. A running turn keeps its existing resources. Templates and skills are discoverable from installed metadata, and extension commands are reported by Pi when the session loads them. Terminal themes require a terminal interface. Plan Mode and secure projects load only selected Markdown resources. [Runtime decision](decisions/2026-12-09-load-selected-pi-packages.md).

## Custom packages

Use **Add package** to choose a local package directory with a package.json and ready-to-use resources and dependencies. Importing the same folder again refreshes its installed snapshot. **Import config** accepts a JSON file or pasted Pi settings, for example `{"packages":["npm:@scope/reviewer@1.2.3","npm:pi-helper"]}`. Unpinned npm entries resolve to an exact version before installation. Imports appear under Installed and follow the same activation defaults. [Local import decision](decisions/2026-12-09-import-custom-pi-packages.md).

## Release checks

Fixture and component tests cover search, cache recovery, draft handoff, install and remove actions, package discovery and restricted-mode arguments. Chromium measures the catalog and its detail dialog at 1024 and 1280 pixels. Before release, verify packaged installation, offline reuse and updates on macOS, Windows and Linux with a template and an executable tool. Include a failed update and a session that was active during a package change.
