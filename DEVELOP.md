# Running and developing Atomic Chat reliably

## What happened in the log

1. **Vite/esbuild errors** (`The service was stopped` / `The service is no longer running`) appeared **after you closed the Atomic Chat window**. Closing the app ends the `cargo run` process → the whole `yarn dev` ends → the child Vite process stops. While stopping, Vite still tries to handle requests (HMR, etc.) and reports that the service is no longer running. This is not a code bug, just a consequence of the dev process shutting down.

2. **Icons are generated on every launch** — the `dev:tauri` script calls `yarn build:icon` every time. This is by design in the project and adds a few seconds to startup.

3. **Rust gets rebuilt** — on the first launch after changes, cargo does an incremental build (~13–40 s). Without Rust changes the build is almost instant.

---

## How to run reliably

### Isolated QA/dev profile

To check the first-run flow without reading or changing your usual profile,
quit Atomic Chat and start it with an absolute directory in
`ATOMIC_CHAT_PROFILE_DIR`. Nothing else needs redirecting (no
`CFFIXED_USER_HOME` or `HOME`):

- Settings live in `<profile>/settings.json` and data in `<profile>/data`; the
  legacy Atomic Chat/Jan directories are not used in this mode. The app hands
  `<profile>/data` to the core it starts (`--data-folder`).
- The main window's webview storage (localStorage, IndexedDB, cookies, caches)
  belongs to the profile too. It holds projects, onboarding progress and
  frontend settings, so a new profile starts with onboarding and with empty
  Projects and Recents. On Windows and Linux it is `<profile>/webview`. On
  macOS WebKit keeps it outside the profile, as
  `~/Library/WebKit/<bundle id or executable name>/WebsiteDataStore/<id>`,
  where `<id>` is the UUID in `<profile>/webview-store-id`. A profile folder
  deleted and created again at the same path gets a new, empty store; the old
  one stays in `~/Library/WebKit` until you delete it.

```bash
ATOMIC_CHAT_PROFILE_DIR=/tmp/atomic-chat-clean-flow yarn dev
```

What the profile does not cover:

- **One Atomic Chat at a time.** The single-instance lock is named after the
  bundle identifier, not the profile: a launch while any Atomic Chat runs
  hands over to it and exits, so quit the usual app first, and two profiles
  cannot run side by side. The identifier stays the same because the
  window-state file, the updater session, the MCP lock files and the default
  WebView2/WebKitGTK folder are all named after it.
- **Shared with the usual app:** window size and position, the updater
  session and the MCP lock files (all in the identifier-named app directories),
  and the operating system's launch-at-login item.
- **Secondary windows** (App Logs, System Monitor, Local API Server Logs) are
  opened by the frontend through Tauri's own window API, which cannot set a
  data store, so they still read the usual webview storage (theme and
  interface settings).
- **macOS 13 and earlier** have no per-profile WebKit stores: the main window
  falls back to the usual webview storage there.

The CLI is the core's and does not read the variable: give it a folder of its
own (it refuses the app's data folder), for example
`bun run ../atomic-chat-core/src/cli/bin.ts --data-folder /tmp/atomic-chat-clean-cli --help`.

The variable is meant for QA and development only. An empty or relative value,
or one containing `..`, is ignored and the app uses the usual profile.

### One terminal, one process

```bash
cd /Users/max/Desktop/desc-app/jan
yarn dev
```

- Wait for `Running target/debug/Atomic Chat` in the log and for the Atomic Chat window to appear.
- **Do not close this terminal**, and if possible **do not close the Atomic Chat window** while developing.
- Edit code in `web-app/` — Vite picks up the changes (hot reload), no restart needed.
- When you edit Rust in `src-tauri/`, Tauri rebuilds and restarts the app on save.

### Design system

Open [Component review](http://localhost:1420/design-system.html) while Vite is running.
To start only the web UI, run `yarn workspace @janhq/web-app vite` from the repository root.
The page uses temporary settings and sample data. Try the controls, search the
Iconoir catalog, or share a [dark, 20 px view](http://localhost:1420/design-system.html?theme=dark&size=20px).
The desktop bundle does not include this development page.

**When you are done:** close the Atomic Chat window, then press **Ctrl+C** once in the terminal. That way both Vite and Tauri shut down predictably, without extra messages about a stopped service.

---

## Routine for every time you sit down to work

1. Open a terminal.
2. `cd /Users/max/Desktop/desc-app/jan`
3. `yarn dev`
4. Wait for the Atomic Chat window to open.
5. Work on the frontend in `web-app/` or the backend in `src-tauri/`.
6. At the end: close the Atomic Chat window → **Ctrl+C** in the terminal.

To run again, just `yarn dev` (no `make dev`), as long as you have not changed dependencies or run `make clean`.

---

## What to edit where

| Task | Where the code is |
|--------|--------|
| UI, screens, components | `web-app/src/` |
| Extension logic, core (TypeScript) | `core/`, `extensions/` |
| Native API, plugins, CLI | `src-tauri/` (Rust) |

After changes in **web-app** no restart is needed — hot reload kicks in. After changes in **Rust**, Tauri rebuilds and restarts the app on its own.

---

## If something goes wrong

- **"The service is no longer running"** — usually means the process has already exited (the window was closed or Ctrl+C was pressed). Just run `yarn dev` again.
- **The window does not open / hangs** — make sure port 1420 is free (`lsof -i :1420`), kill old processes and run `yarn dev` again.
- **After switching branches or pulling** — if needed, run `make dev` once (full install and build), then go back to just `yarn dev`.
- **A new `src-tauri/.env` is ignored** — the build script watches that file only while it exists, so after creating it run `touch src-tauri/build.rs` once; edits to an existing `.env` are picked up on their own.

---

## Where Atomic Chat stores data on Windows

Dev (`make dev-windows-cpu` / `yarn dev`) and the installed `Atomic Chat.exe` **share the same data folders** — there is no separate dev profile. Anything you delete from these paths affects both.

| Path | Contents | Cleared by |
|---|---|---|
| `%APPDATA%\Atomic Chat\data\llamacpp-upstream\backends\` | Downloaded llama.cpp backend builds (CPU / CUDA 12.4 / CUDA 13.1 / Vulkan), sourced from `ggml-org/llama.cpp`. Active path on Windows since ADR 2026-05-22 *Windows ships only `llamacpp-upstream`*. | `make dev-windows-cpu`, `make clean-windows-all`, uninstaller (Delete app data) |
| `%APPDATA%\Atomic Chat\data\llamacpp\backends\` | **Legacy** (pre-2026-05-22) turboquant `llamacpp` backends. Left orphaned on existing installs and ignored by the Windows app; safe to delete manually. Models under `data\llamacpp\models\` are still active (shared root). | manual delete, `make clean-windows-all`, uninstaller |
| `%APPDATA%\Atomic Chat\data\models\` | Downloaded GGUF / MLX models | factory reset (UI), `make clean-windows-all`, uninstaller |
| `%APPDATA%\Atomic Chat\data\threads\` | Chat history | factory reset, `make clean-windows-all`, uninstaller |
| `%APPDATA%\Atomic Chat\data\diffusion\backends\` | Downloaded `stable-diffusion.cpp` (`sd-server`) builds, one tree per tag and backend id, sourced from `leejet/stable-diffusion.cpp` via `atomic-chat-conf/backends/sdcpp-manifest.json`. Trees carry an `.atomic-owned` marker. | factory reset, `make clean-windows-all`, uninstaller |
| `%APPDATA%\Atomic Chat\data\diffusion\models\` | Image-generation checkpoints (`<family>\*.gguf`) and shared side files (`shared\<repo>\`: VAE, text encoders). Deliberately outside `models\` so the hub and the local-model scanner never list them. | factory reset, `make clean-windows-all`, uninstaller |
| `%APPDATA%\Atomic Chat\data\audio\backends\` | Downloaded `audio.cpp` (`audiocpp_server`) builds, installed by the core from `atomic-chat-conf/backends/audiocpp-manifest.json`, one tree per tag and backend id, with an `.atomic-owned` marker. | factory reset, `make clean-windows-all`, uninstaller |
| `%APPDATA%\Atomic Chat\data\audio\models\` | Audio models, one GGUF per catalog quant, named by the `audio` collection of `atomic-chat-conf/models/catalog.json`. Outside `models\` for the same reason as the image checkpoints. | factory reset, `make clean-windows-all`, uninstaller |
| `%APPDATA%\Atomic Chat\data\audios\` | The Audios gallery: `<jobId>.wav` beside its `<jobId>.json` recipe. | factory reset, `make clean-windows-all`, uninstaller |
| `%APPDATA%\Atomic Chat\data\images\` | Generated images (`<jobId>-<nn>.png` with the recipe in a PNG `tEXt` chunk, `.thumb.png` beside each) and `.flags.json`. Relocatable from Settings → Media. | factory reset, `make clean-windows-all`, uninstaller |
| `%APPDATA%\Atomic Chat\data\extensions\` | Installed extensions (`@janhq/*`, `llamacpp-extension`, …) | factory reset, `make clean-windows-all`, uninstaller |
| `%APPDATA%\Atomic Chat\data\logs\app.log` | Application logs (`tauri_plugin_log`) | factory reset, `make clean-windows-all`, uninstaller |
| `%APPDATA%\Atomic Chat\data\store.json` | Migration / version store | factory reset, `make clean-windows-all`, uninstaller |
| `%APPDATA%\Atomic Chat\data\mcp_config.json` | MCP servers config | factory reset, `make clean-windows-all`, uninstaller |
| `%APPDATA%\chat.atomic.app\settings.json` | Current `AppConfiguration` (`{ data_folder: ... }`) — new installs | `make clean-windows-all`, uninstaller (Tauri default) |
| `%APPDATA%\Atomic-Chat\settings.json` | Legacy `settings.json` (only present on older installs) | `make clean-windows-all`, uninstaller |
| `%LOCALAPPDATA%\chat.atomic.app\EBWebView\` | WebView2 storage incl. `localStorage` (`setupCompleted`, `llama_cpp_pending_backend`, `llama_cpp_better_backend_recommendation`, …) | `make dev-windows-cpu` (Local Storage only), `make clean-windows-all`, uninstaller |

### Why three different APPDATA folders

`[Cargo.toml].name = "Atomic-Chat"` ≠ `productName = "Atomic Chat"` ≠ `identifier = "chat.atomic.app"`. This is intentional historical layout; renaming any of them would break user-data migrations. Just be aware that the same product writes into three sibling APPDATA directories.

### How to reset for testing

| Need | Command |
|---|---|
| Re-test the bundled CPU backend → GPU auto-download flow | `make dev-windows-cpu` (clears only `backends/` + WebView2 Local Storage + `settings.json`) |
| Full wipe (all data, settings, WebView2 cache) — true first-launch | `make clean-windows-all CONFIRM=1` |
| In-app reset (keeps downloaded backends and the active backend selection) | `Settings → General → Reset to Factory Default` |
| End-user uninstall + delete data | Uninstaller → enable **Delete app data** checkbox |

### Custom data folder

If a user has relocated the data folder via `Settings → Advanced → Change data folder location` (`change_app_data_folder`), the uninstaller and `make clean-windows-all` **do not** delete that custom path — only the default `%APPDATA%\Atomic Chat\` is cleaned. Removing a custom data folder is the user's responsibility.

### Embedded pi profile

Desktop Agent development uses `<data>/pi-agent/` under the configured application data folder. Each thread has a subdirectory containing its model configuration and sessions. The sidecar receives that thread directory through `PI_CODING_AGENT_DIR`. Its sessions belong to Atomic Chat. Launch integrations manage the external pi installation separately.

Use a fresh profile and working directory for RPC smoke tests. The managed provider resolves its loopback API key from the child environment. Resume a thread with its recorded session file after changing the served model or endpoint.

## Simple setup card copy

To preview new labels and descriptions, set `VITE_ONBOARDING_CARD_COPY` in `web-app/.env.development.local` and restart Vite. Values are public UI text. Use the same keys and locale objects as `collections.recommended.onboarding_cards` in the managed catalog.

```dotenv
VITE_ONBOARDING_CARD_COPY='{"atomicchat/qwen4-35b-a3b-gguf":{"en":{"label":"Everyday & agents","description":"Draft emails or delegate a task to an agent."}},"strata:qwen38":{"en":{"label":"Coding","description":"Review code and write tests locally."}}}'
```

Only listed cards are overridden. Remove the variable and restart Vite to return to catalog copy. The override does not change model selection, quantization or engines.

## FastFlowLM desktop development

FastFlowLM is offered by core on Windows 11/Linux x64 with AMD XDNA2. macOS can run contract and frontend checks, but cannot establish desktop NPU acceptance. Production core binaries follow `package.json` → `atomicCore.version`; the public SDK is pinned to `0.22.0`.

For an unreleased core, import both binaries together; the explicit version also controls the Tauri build's handshake stamp:

```bash
ATOMIC_CORE_VERSION=<version> \
ATOMIC_CORE_LOCAL=<absolute-cli-binary> \
ATOMIC_APP_CORE_LOCAL=<absolute-app-core-binary> make download-core
```

Keep `ATOMIC_CORE_VERSION` in the process environment when building Tauri against that pair. Omit all three overrides and run `make download-core` to return to the production pin. No environment override is stored in the repository.

Use `VITE_ATOMIC_MODEL_CATALOG_URL=file://<absolute-conf-checkout>/catalog.json` for the frontend's complete shared catalog. Start the app with `ATOMIC_FASTFLOWLM_MANIFEST_URL=file://<absolute-conf-checkout>/backends/fastflowlm-manifest.json` and `ATOMIC_FASTFLOWLM_ENVIRONMENT_MANIFEST_URL=file://<absolute-environment-manifest>` for core's build/environment sources. These are development overrides; do not change production URLs. Restart Vite after changing its `VITE_` source.

The existing application data folder contains `fastflowlm/models/<variant>` for accepted model files and `fastflowlm/transfers/<variant>` for download/publication/removal journals, staging and previous copies. Resume reads the saved plan even if conf has changed. Startup recovers already persisted mutations; unfinished byte transfers return paused. Do not remove these journals to clear a busy model: they carry the maintenance request identity and may protect the previous valid installation.

The NPU preparation panel shows core's manual driver guidance. Its commands are display-only. Consent to automatic memory-limit preparation is bound to the displayed account, service, plan digest and revision. The trusted helper's original receipt is recovered after a lost response; an unknown launch is not repeated. Test actual UAC/pkexec and desktop restart/reboot on the target OS before claiming acceptance. Never use a root or shell probe as evidence for the app's runtime account.

## Strata desktop development

Strata uses the pinned `atomic-chat-core` and `atomic-chat-app-core` binaries
and browser client from the same release. To develop against a local core,
build its SDK and point the web workspace at that package. Set
`ATOMIC_CORE_LOCAL` and `ATOMIC_APP_CORE_LOCAL` to the absolute paths of the
matching host binaries, then run `make download-core`.

The app defaults to the catalog and engine manifest on `atomic-chat-conf/main`.
For a local desktop launch with test configuration, export these variables
in the dev shell:

- `ATOMIC_STRATA_MANIFEST_URL=file:///absolute/path/to/atomic-chat-conf/backends/strata-manifest.json`
- `ATOMIC_MODEL_CATALOG_URL=file:///absolute/path/to/atomic-chat-conf/models/catalog.json`

The first variable goes to the core owner. Vite passes the second one to the
unified catalog reader. Use an installable manifest with a verified bundle
for live testing.

In the Hub, select Strata and open a model to see the core's compatibility and
space check. Install the engine if prompted, then download the pinned files or
select a folder containing the complete source set. Atomic Chat manages the
bundled Python, prepares the model locally, and shows it in chat when core
reports it ready. Resume interrupted acquisition or preparation from the
model card or Downloads.

## Splash desktop development

For the released dependency, install the pinned SDK and run `make download-core`.
The app checks both executables against the version pinned in `package.json`.

To test an unreleased candidate, use the SDK and both executables from the same
local `atomic-chat-core` build.
Link the built SDK at `web-app/node_modules/@atomic-chat/core`, then run
`make download-core` with `ATOMIC_CORE_VERSION`, `ATOMIC_CORE_LOCAL`, and
`ATOMIC_APP_CORE_LOCAL` set to the candidate version and absolute binary paths.
Keep `ATOMIC_CORE_VERSION` in the environment when building Tauri so its
handshake expects the candidate. Start the development app from a shell with
these two source overrides:

```bash
export ATOMIC_SPLASH_MANIFEST_URL=file:///absolute/atomic-chat-conf/backends/splash-manifest.json
export ATOMIC_MODEL_CATALOG_URL=file:///absolute/atomic-chat-conf/models/catalog.json
```

Tauri passes both values to core. Vite also uses the model catalog override
for the Hub. Use a separate data folder for candidate testing. The application
release pins continue to select the published SDK and binaries.

For a pinned catalog profile, the Splash section in the Hub shows available
packages, the selected files, and projected disk usage. Select a local folder
if it already contains the pinned target files at the repository-relative
paths. Splash validates those files, and the original folder continues to own
them.
When the library already carries the same single-file GGUF, the Hub offers
its registered weights. Preparation verifies them against the catalog SHA-256.
For third-party GGUF and safetensors, **Check snapshot** verifies the
immutable revision and bounded weight headers before queuing the selected
checkpoint and draft. Safetensors uses its configuration, index and tokenizer
files to select the layout. The job records SHA-256 from the Hub's LFS object
or from verified Git blob bytes. Choose a local folder if the remote source
cannot supply a verifiable object. Splash checks model compatibility during
local preparation.

Installed Splash variants have stable launch IDs derived from the owner and
variant. Chat and capabilities use the exact selection even if two entries
share the same public model ID.
If an external folder moves, expand its Installed entry and select **Locate
source files**. Choose the folder containing the same target and vision files
at their original relative paths. Preparation compares the original SHA-256
pins before restoring the binding and retains its launch ID.

The Download Manager and the model card act on the same job. A paused or
interrupted job can resume its saved plan even if the catalog changes. Select
the queue row's title to open its exact variant and saved controls.
The transfer journal lives under `splash/transfers/` in the data folder.
Shared draft downloads occupy `splash/auxiliary/`. The owner library keeps each
downloaded target in its reserved generation and receives `model.yml` after
the core has verified the candidate and committed to publication. Each running
job can pause or cancel independently. A shared draft transfer keeps going while
any active job still needs it. Bytes from an interrupted transfer stay available
when the job resumes. Cleanup reclaims only app-owned draft files after the
last binding, unfinished job and active reader release them. Cancelling during
preparation keeps the completed downloads for retry. **Discard saved download**
releases the hold. After a rollback, Atomic Chat removes a managed generation's
downloaded target files only when the core grants a filesystem lease.

If a legacy engine refuses to change or remove weights used by Splash, open
the installed model in the Hub and confirm detaching each affected variant.
Detaching stops the variant and removes its Splash binding. The source weights
and their legacy model record remain available.

For a registered, catalog-backed Splash model, **Prepare replacement** builds
a new generation beside the old files. **Confirm replacement** lists the
affected Splash variants before the core stops their sessions and switches
the registry. Compatible variants retain their public model IDs, drafts and
adapters. When several records refer to the same verified weight and optional
projector, the guard stays active until every record has been switched.
The download queue reports one replacement job and awaits confirmation for
the entire group.

## Announce a production release in Discord

The release command sends the change bullets from GitHub to AI/ML API
using `AIMLAPI_API_KEY` and the release notes model (`RELEASE_NOTES_MODEL`,
default `z-ai/glm-5.3-flash`). This includes dry runs. Set these in the
release shell or the ignored root `.env`. The API key also accepts an
`op://` reference. If the key is missing, the request fails or the model
returns invalid copy, the script warns and previews a local template.
The script adds the version and links, disables mentions and fits whole
bullets into one message. Each invocation generates its own preview.

Set `ATOMIC_DISCORD_BOT_TOKEN` in the release shell or the ignored root
`.env`. Use a 1Password secret reference in the file, for example
`ATOMIC_DISCORD_BOT_TOKEN=op://vault-id/item-id/credential`. The release
script resolves it with `op read` only when sending. The shell takes
precedence. Keep this credential out of web-app and Tauri build settings.
The bot needs View Channel, Read Message History and Send Messages in
[Atomic Chat announcements](https://discord.com/channels/1486762360784949378/1508508674761691247).

1. Preview the GitHub release notes as a Discord post with
   `make release-prod 2.6.11 DRY_RUN=1`. Substitute the version being shipped.
   The preview works without Discord credentials.
2. Run `make release-prod 2.6.11` and review the preview before confirming.
   A new release sends exactly that preview after the download manifest and README are
   updated. A rerun for an already published version skips Discord.
3. If publication succeeded but the announcement was missed, run
   `node scripts/release-prod.mjs --tag 2.6.11 --discord-only` for the latest
   release. This checks the last 100 messages for the release link before
   sending. It leaves GitHub, the download manifest and the Store untouched.

A Discord failure prints the retry command and sets a nonzero exit status.
The Microsoft Store workflow still runs. No step pings the server.
