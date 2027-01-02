# Engineering Decisions (ADR)

One decision per file. Append-only: never edit or delete an existing record — if a
decision is reversed, add a new one that says which record it supersedes.

**Adding a record**

1. Copy `_TEMPLATE.md` → `docs/decisions/YYYY-MM-DD-short-slug.md` and fill it in.
2. Add one line to the right section of this index.
3. Do **not** paste the record body into `AGENTS.md`.

651 records, 2026-05-19 → 2026-12-30.

---

## Load-bearing — read before touching platform / provider / agent code

- **2026-12-15** — [Execute one occurrence and checkpoint its result](2026-12-15-execute-one-scheduled-step.md)
- **2026-12-15** — [Guide scheduling requests with a bundled skill](2026-12-15-guide-agent-scheduling.md)
- **2026-12-30** — [Select DeepSeek 1214 quantizations by worker capability](2026-12-30-deepseek-r2.md)
- **2026-12-15** — [Show SSD streaming for Maya weights in the Hub](2026-12-15-maya-hub-streaming.md)
- **2026-12-15** — [Scope Maya settings to DeepSeek loads](2026-12-15-scope-maya-settings-to-deepseek-loads.md)
- **2026-12-11** — [Version the Qwen4 catalog entry for CUDA support](2026-12-11-version-strata-qwen4-catalog-entry.md)
- **2026-12-07** — [Prefer compatible AtomicChat builds in engine discovery](2026-12-07-prefer-atomicchat-models-in-engine-discovery.md)
- **2026-12-04** — [Add Atomic Engine as a local GGUF provider](2026-12-04-add-atomic-engine.md)
- **2026-08-13** — [Mirror and sign upstream llama.cpp releases in atomic-chat-conf](2026-08-13-mirror-and-sign-upstream-llama-cpp-in-atomic-chat-conf.md)
- **2026-08-13** — [Add Windows ROCm to the upstream backend matrix](2026-08-13-add-windows-rocm-to-the-upstream-backend-matrix.md)
- **2026-07-28** — [Ship dual llama providers on Windows and Linux](2026-07-28-ship-dual-llama-providers-on-windows-and-linux.md)
- **2026-05-19** — [Product identity is "Atomic Chat"; new code stops carrying Jan branding](2026-05-19-product-identity-is-atomic-chat-new-code-stops-carrying-jan.md)
- **2026-05-22** — [Windows ships only `llamacpp-upstream`, sourced from `ggml-org/llama.cpp`](2026-05-22-windows-ships-only-llamacpp-upstream-sourced-from-ggml-org.md)
- **2026-05-28** — [Linux ships only `llamacpp-upstream` (AppImage, upstream `ggml-org/llama.cpp`); Vulkan is the sole GPU path](2026-05-28-linux-ships-only-llamacpp-upstream-appimage-upstream-ggml-org.md)
- **2026-05-19** — [Ship upstream `ggml-org/llama.cpp` as a second macOS provider, no fork](2026-05-19-ship-upstream-ggml-org-llama-cpp-as-a-second-macos-provider-no.md)
- **2026-05-19** — [Use `AtomicBot-ai/mlx-vlm` as the MLX backend](2026-05-19-use-atomicbot-ai-mlx-vlm-as-the-mlx-backend.md)
- **2026-05-19** — [Use `AtomicBot-ai/atomic-llama-cpp-turboquant` as the LLM backend](2026-05-19-use-atomicbot-ai-atomic-llama-cpp-turboquant-as-the-llm-backend.md)
- **2026-05-22** — [Pin static WiX `upgradeCode` to legacy Jan UUID for in-place MSI upgrades](2026-05-22-pin-static-wix-upgradecode-to-legacy-jan-uuid-for-in-place-msi.md)
- **2026-07-16** — [Isolate the first autonomous agent loop in the Rust backend](2026-07-16-isolate-the-first-autonomous-agent-loop-in-the-rust-backend.md)
- **2026-07-17** — [Route Agent threads through direct IPC with run-scoped HITL](2026-07-17-route-agent-threads-through-direct-ipc-with-run-scoped-hitl.md)
- **2026-07-24** — [Restrict Agent mode to local llama.cpp providers](2026-07-24-restrict-agent-mode-to-local-llama-cpp-providers.md)
- **2026-07-20** — [Give Agent runs a shared default workspace](2026-07-20-give-agent-runs-a-shared-default-workspace.md)
- **2026-06-09** — [Default the macOS local llama.cpp engine to `llamacpp-upstream` so the Recommended Gemma 4 vision model loads out of the box (ATO-116)](2026-06-09-default-the-macos-local-llama-cpp-engine-to-llamacpp-upstream.md)

---

## Local image & video generation (33)

- **2026-11-02** — [Open the Audios studio in releases, on the unified catalog's audio collection](2026-11-02-open-the-audios-studio-in-releases-on-the-unified-catalog.md) — flag on for desktop releases; models from `catalog.json`'s `audio` collection; resume only the same pinned plan. Supersedes the dev-only clauses of 2026-10-27 and 2026-11-01.
- **2026-11-01** — [Run the Audios studio on the core's audio.cpp and conf's audio catalog](2026-11-01-run-the-audios-studio-on-the-core-and-the-audio-catalog.md) — `services/audio/`, the catalog's `controls` decide the form, a core without audio is a quiet state; still dev-only.
- **2026-10-30** — [Pin media artifacts and stop on remote size changes](2026-10-30-pin-media-artifacts-and-stop-on-remote-size-changes.md)

- **2026-10-27** — [Lay out an Audios studio, in dev builds only until there is an audio engine](2026-10-27-lay-out-an-audios-studio-in-dev-builds-only.md) — `PlatformFeature.AUDIO_GENERATION`; candidate models, Download and Generate off until the audio engine lands.
- **2026-10-26** — [Judge an image model against the RAM it shares on a Mac, and ask before a run that will not fit](2026-10-26-judge-an-image-model-against-the-ram-it-shares-on-a-mac.md)
- **2026-10-22** — [Size the media viewer to its preview and give the gallery the rest](2026-10-22-size-the-media-viewer-to-its-preview-and-give-the-gallery-the-rest.md)
- **2026-10-22** — [Show only the generation settings a recipe can vouch for](2026-10-22-show-only-the-generation-settings-a-recipe-can-vouch-for.md)
- **2026-10-13** — [Offer providers' media models beside the local ones, through the core](2026-10-13-offer-providers-media-models-beside-the-local-ones.md)
- **2026-10-09** — [Run Qwen-Image-2.1-Turbo as a Qwen-Image-2.1 sibling](2026-10-09-run-qwen-image-2-1-turbo-as-a-qwen-image-2-1-sibling.md)
- **2026-10-07** — [Install the media engine and MLX through the core, and ship mlx-server by conf's manifest](2026-10-07-install-media-and-mlx-engines-through-the-core.md) — supersedes the desktop-installer parts of the 2026-10-06 probe-fallback record.
- **2026-10-07** — [Move installed media engines onto the fork's build with an `-a<rev>` tag](2026-10-07-move-installed-media-engines-onto-the-fork-build-with-an-atomic-tag.md) — supersedes the no-suffix clause of the 2026-10-06 fork record.
- **2026-10-06** — [Fall back from a media engine build that fails its probe, and stop shipping Windows ROCm](2026-10-06-fall-back-from-a-media-engine-build-that-fails-its-probe.md)
- **2026-10-06** — [Build every stable-diffusion.cpp engine in an Atomic fork, mirrored under the upstream tag](2026-10-06-build-every-stable-diffusion-cpp-engine-in-an-atomic-fork.md)
- **2026-09-30** — [Shape the media form for the picked model, and let Generate start it](2026-09-30-shape-the-media-form-for-the-picked-model.md)
- **2026-09-30** — [Keep image and video models on a discrete GPU](2026-09-30-keep-media-models-on-a-discrete-gpu.md)
- **2026-09-30** — [Put Reset beside the media knobs, and warn about a swapping clip in the dialog only](2026-09-30-reset-beside-the-media-knobs-and-warn-about-swap-in-the-dialog-only.md) — narrows the 2026-09-28 estimate record: no red line for `exceeds`.
- **2026-09-30** — [Name the Images and Video pages in their heading, and pick the mode under it](2026-09-30-name-the-media-page-in-its-heading-and-pick-the-mode-under-it.md)
- **2026-09-29** — [Pick the image and video mode on the page, not in the sidebar](2026-09-29-pick-the-image-and-video-mode-on-the-page.md)
- **2026-09-29** — [Install the media engine in one click, with no setup tour](2026-09-29-install-the-media-engine-in-one-click.md)
- **2026-09-29** — [Keep the video progress inside the preview frame](2026-09-29-keep-the-video-progress-inside-the-preview-frame.md)
- **2026-09-28** — [Show the core's video estimate, and confirm before a clip that swaps](2026-09-28-show-a-video-estimate-and-confirm-before-swapping.md)
- **2026-09-22** — [Wire the chat side of the GPU arbitration at the model-load chokepoint](2026-09-22-wire-the-chat-side-of-the-gpu-arbitration.md) — `releaseGpuForChat` was defined by the 2026-09-10 record and called from nowhere.

- **2026-09-21** — [Gate Qwen-Image-2.1 on the installed engine](2026-09-21-gate-qwen-image-2-1-on-installed-engine.md)
- **2026-09-21** — [Catalog Qwen-Image-2.1 for non-commercial use](2026-09-21-catalog-qwen-image-2-1-for-non-commercial-use.md)
- **2026-09-18** — [Image generation, load cancellation and Remote & LAN run in the core](2026-09-18-image-generation-load-cancel-and-remote-access-run-in-the-core.md)
- **2026-09-18** — [Keep the image-generation data layout the core now owns](2026-09-18-keep-the-image-generation-data-layout-the-core-now-owns.md)
- **2026-09-10** — [Generate images locally with stable-diffusion.cpp in its own Tauri plugin](2026-09-10-generate-images-locally-with-stable-diffusion-cpp-in-its-own-plugin.md)
- **2026-09-10** — [Mirror, pin and verify stable-diffusion.cpp prebuilts in atomic-chat-conf](2026-09-10-mirror-pin-and-verify-stable-diffusion-cpp-prebuilts-in-atomic-chat-conf.md)
- **2026-09-10** — [Arbitrate the GPU between chat and diffusion in the web app](2026-09-10-arbitrate-the-gpu-between-chat-and-diffusion-in-the-web-app.md)
- **2026-09-10** — [Store generated media under the data folder with recipes in PNG chunks](2026-09-10-store-generated-media-under-the-data-folder-with-recipes-in-png-chunks.md)
- **2026-09-10** — [Serve `/v1/images/generations` from the local API server, b64 only, hidden from `/v1/models`](2026-09-10-serve-openai-images-generations-from-the-local-api-server.md)
- **2026-09-10** — [Pin the text encoder to CPU under Metal, and restart on the CPU backend after a ggml abort](2026-09-10-pin-the-text-encoder-to-cpu-under-metal-and-restart-on-cpu-after-a-ggml-abort.md)
- **2026-09-10** — [Curate the diffusion model catalog in atomic-chat-conf](2026-09-10-curate-the-diffusion-model-catalog-in-atomic-chat-conf.md)

## Launch page & external coding agents (27)

- **2026-12-25** — [Confirm original project folders during chat import](2026-12-25-confirm-imported-project-folders.md)

- **2026-12-23** — [Import Pi and GitHub Copilot CLI sessions into Agent](2026-12-23-pi-copilot-history.md)

- **2026-12-22** — [Import external conversations only into Agent](2026-12-22-agent-only-history-import.md)

- **2026-12-22** — [Resume imported conversations in Agent](2026-12-22-resume-imported-conversations-in-agent.md)

- **2026-12-22** — [Group imported chats by working folder](2026-12-22-import-agent-projects.md)

- **2026-12-22** — [Import local agent conversations as ordinary chats](2026-12-22-import-local-agent-chats.md)

- **2026-10-28** — [Propagate current credentials through each external agent's native configuration](2026-10-28-propagate-current-credentials-to-external-agents.md)

- **2026-10-27** — [Run Codex on an Atomic Chat profile (`codex --profile atomic-chat`), never the shared `~/.codex/config.toml`; repair what earlier releases wrote there](2026-10-27-run-codex-on-its-own-profile-not-the-shared-config.md)
- **2026-09-21** — [Add ZCode as a Launch-page coding agent, configured by merging an `atomic-chat` provider into `~/.zcode/v2/provider_config.json` — no install](2026-09-21-add-zcode-as-a-launch-page-coding-agent.md)
- **2026-09-01** — [Track OpenClaw 2026.8: detect the app-installed CLI, widen an existing `modelPolicy.allow`, and gate the npm/Node prerequisites](2026-09-01-track-openclaw-2026-8-detect-the-app-installed-cli-widen.md)
- **2026-08-25** — [Add Atomic Agent as a one-click Launch-page assistant, configured by merging an `openai-compatible` provider into `~/.atomic-agent/config.json`](2026-08-25-add-atomic-agent-as-a-one-click-launch-page-assistant.md)
- **2026-08-20** — [Narrow `atomic-chat-cli` to models / serve / launch / server status](2026-08-20-narrow-atomic-chat-cli-to-models-serve-launch-and-server-status.md)
- **2026-08-18** — [Add DeepSeek Harness (`dsh`) as a one-click Launch-page coding agent, configured by merging a hand-declared `llm-pi-ai` route into `$DSH_HOME/settings.yaml`](2026-08-18-add-deepseek-harness-as-a-launch-page-coding-agent.md)
- **2026-07-07** — [Fall back to the Local API Server's "Current Model" when configuring Launch-page agents against a cloud-provider selection](2026-07-07-fall-back-to-the-local-api-server-s-current-model-when.md)
- **2026-07-01** — [Fix Hermes Agent config on Windows writing to the wrong file (`%USERPROFILE%\.hermes` vs the installer's real `HERMES_HOME`), plus a stale-registry-env guard](2026-07-01-fix-hermes-agent-config-on-windows-writing-to-the-wrong-file.md)
- **2026-06-29** — [Refresh PATH (+ npm global prefix) for the Launch-page interactive agent terminal so npm-installed agent shims resolve on Windows from the packaged app](2026-06-29-refresh-path-npm-global-prefix-for-the-launch-page-interactive.md)
- **2026-06-29** — [Auto-install Node.js/npm via `winget` when an npm-based Launch-page agent is installed on a Windows host without npm (graceful fallback to the nodejs.org error)](2026-06-29-auto-install-node-js-npm-via-winget-when-an-npm-based-launch.md)
- **2026-06-25** — [Propagate the app proxy into Launch-page agent installers, refresh the Windows PATH at install/detect time, and stop "Find optimal backend" picking Vulkan on integrated-only iGPUs](2026-06-25-propagate-the-app-proxy-into-launch-page-agent-installers.md)
- **2026-06-15** — [Detect Launch-page agents installed inside WSL + add a manual binary-path override (detection-only) (ATO-169)](2026-06-15-detect-launch-page-agents-installed-inside-wsl-add-a-manual.md)
- **2026-06-15** — [Add MiMo Code (Xiaomi) as a one-click Launch-page coding agent](2026-06-15-add-mimo-code-xiaomi-as-a-one-click-launch-page-coding-agent.md)
- **2026-06-15** — [Add Cline CLI as a one-click Launch-page coding agent (configure by running `cline auth`, not writing a file)](2026-06-15-add-cline-cli-as-a-one-click-launch-page-coding-agent-configure.md)
- **2026-06-10** — [Add Pi, Goose, OpenHands, and KiloCode as one-click Launch-page coding agents](2026-06-10-add-pi-goose-openhands-and-kilocode-as-one-click-launch-page.md)
- **2026-06-05** — [Parse `openclaw.json` with a JSON5-lenient parser (ATO-87)](2026-06-05-parse-openclaw-json-with-a-json5-lenient-parser-ato-87.md)
- **2026-06-04** — [Resolve the login-shell PATH for Launch-page agent detection/install (fix `command not found` in packaged macOS builds)](2026-06-04-resolve-the-login-shell-path-for-launch-page-agent-detection.md)
- **2026-06-03** — [Fix OpenClaw Launch integration: select the model as primary, use the bare catalog id, and seed `gateway.auth.mode: "none"` on loopback](2026-06-03-fix-openclaw-launch-integration-select-the-model-as-primary-use.md)
- **2026-06-02** — [Add a `/v1/responses` translation shim to the local proxy so Codex CLI works on llama.cpp models](2026-06-02-add-a-v1-responses-translation-shim-to-the-local-proxy-so-codex.md)
- **2026-06-01** — [Add a "Launch" page to install + configure external coding agents / assistants against the local OpenAI-compatible API](2026-06-01-add-a-launch-page-to-install-configure-external-coding-agents.md)

## Agent mode — autonomous loop, tools, skills, workspace (82)

- **2026-12-24** — [Show external folders used by Pi in Files](2026-12-24-pi-external-folders.md)
- **2026-12-24** — [Separate Skills, Connectors and Packages in the composer](2026-12-24-composer-tools-sections.md)
- **2026-12-24** — [Place Files in the active conversation](2026-12-24-thread-files-control.md)
- **2026-12-24** — [Allow manual compaction of short Agent tasks](2026-12-24-manual-agent-compaction.md)
- **2026-12-24** — [Keep Agent plan revisions separate from Pi history](2026-12-24-review-agent-documents.md)
- **2026-12-24** — [Scope tool and skill choices to the Agent task](2026-12-24-task-tools-and-skills.md)
- **2026-12-24** — [Keep Project Files and preview state with the task](2026-12-24-project-files-and-preview.md)
- **2026-12-24** — [Keep a report for each scheduled run](2026-12-24-scheduled-run-reports.md)
- **2026-12-23** — [Render structured file previews locally](2026-12-23-structured-file-previews.md)
- **2026-12-23** — [Open Agent file links in the workspace viewer](2026-12-23-preview-agent-file-links.md)
- **2026-12-14** — [Schedule desktop agent tasks locally](2026-12-14-schedule-desktop-agent-tasks.md)
- **2026-12-14** — [Default new chats and agent tasks to Auto](2026-12-14-default-new-chats-to-auto.md)
- **2026-12-09** — [Snapshot local Pi package imports](2026-12-09-import-custom-pi-packages.md)
- **2026-12-10** — [Enable installed Pi packages by default](2026-12-10-enable-installed-pi-packages.md)
- **2026-12-09** — [Load selected Pi packages per chat](2026-12-09-load-selected-pi-packages.md)
- **2026-12-08** — [Clone a settled Pi branch](2026-12-08-clone-a-settled-pi-branch.md)
- **2026-12-08** — [Restore unanswered agent questions across launches](2026-12-08-restore-unanswered-agent-questions.md)
- **2026-12-08** — [Share pending agent input with the sidebar](2026-12-08-share-pending-agent-input-with-the-sidebar.md)
- **2026-12-08** — [Use the task composer for pending questions](2026-12-08-use-the-task-composer-for-pending-questions.md)
- **2026-12-08** — [Render written clarification choices in settled tasks](2026-12-08-render-written-clarification-choices.md)
- **2026-12-08** — [Group agent questions in the transcript](2026-12-08-group-agent-questions-in-the-transcript.md)
- **2026-12-08** — [Enforce read-only planning in Pi sessions](2026-12-08-enforce-read-only-planning-in-pi-sessions.md)
- **2026-12-07** — [Bound individual Pi generations and preserve interrupted turns](2026-12-07-bound-pi-generations-and-preserve-interrupted-turns.md)
- **2026-12-10** — [Use the reported local session window in Agent](2026-12-10-use-the-reported-local-session-window-in-agent.md)
- **2026-12-01** — [Deliver Pi clarifications and scope approvals to one task](2026-12-01-deliver-pi-clarifications-and-task-approvals.md)
- **2026-11-27** — [Use the chat run settings for pi tasks](2026-11-27-use-chat-run-settings-for-pi-tasks.md)
- **2026-11-27** — [Share projects between Chat and Agent](2026-11-27-share-projects-between-chat-and-agent.md)
- **2026-11-27** — [Run desktop Agent threads with a bundled pi process](2026-11-27-bundle-pi-for-agent-threads.md)
- **2026-12-01** — [Own processes for the lifetime of a pi session](2026-12-01-own-pi-session-processes.md)
- **2026-10-20** — [Always offer chat commands, with no Run commands switch](2026-10-20-always-offer-chat-commands-without-a-switch.md)
- **2026-10-17** — [Confine a secure project's commands to its folders with MXC](2026-10-17-confine-secure-projects-commands-to-their-folders-with-mxc.md)
- **2026-10-15** — [Grant directory enumeration and decode Windows chat output](2026-10-15-fix-windows-chat-directory-enumeration-and-output.md)
- **2026-10-15** — [Let chat commands reach the user's Desktop, Documents and Downloads](2026-10-15-let-chat-commands-reach-the-users-own-folders.md)
- **2026-10-15** — [Hide Agent mode; every turn runs on the chat pipeline](2026-10-15-hide-agent-mode.md)
- **2026-10-15** — [Run terminal commands and scripts from chat](2026-10-15-run-commands-and-scripts-from-chat.md)
- **2026-10-15** — [Sandbox chat commands with Microsoft MXC on Windows](2026-10-15-sandbox-chat-commands-with-mxc-on-windows.md)
- **2026-09-17** — [Fall back to keyless search when hosted Exa is unavailable](2026-09-17-fallback-to-keyless-search-when-hosted-exa-is-unavailable.md)
- **2026-09-16** — [Reserve the thinking budget on top of the tool-call budget](2026-09-16-reserve-the-thinking-budget-on-top-of-the-tool-call-budget.md)
- **2026-09-15** — [Restore loaded skills from disk, not from the session copy](2026-09-15-restore-loaded-skills-from-disk-not-from-the-session.md)
- **2026-09-15** — [Classify a cut-off tool call by its cause and give the repair the step's budget](2026-09-15-fail-truncated-tool-calls-as-budget-and-size-the-repair.md)
- **2026-09-14** — [Carry per-thread Agent mode onto the global toggle](2026-09-14-carry-per-thread-agent-mode-onto-the-global-toggle.md)
- **2026-09-14** — [Re-read skill bodies when a skill changes](2026-09-14-re-read-skill-bodies-when-a-skill-changes.md)
- **2026-08-27** — [Give the agent native RAG tools over the existing vector collections](2026-08-27-native-agent-rag-tools.md)
- **2026-08-27** — [Unify chat and agent on the agent engine](2026-08-27-unify-chat-and-agent-on-the-agent-engine.md)
- **2026-08-18** — [Let Agent turns think, and apply the same thinking level chat uses](2026-08-18-let-agent-turns-think-and-apply-the-thinking-level.md)
- **2026-08-18** — [Extend Agent mode to MLX and cloud tool providers](2026-08-18-extend-agent-mode-to-mlx-and-cloud-tool-providers.md)
- **2026-07-31** — [Raise the Agent tool-step completion deadline to 600 seconds](2026-07-31-raise-agent-tool-step-completion-deadline-to-600-seconds.md)
- **2026-07-27** — [Run Windows GAIA evaluation on the selected upstream GPU backend](2026-07-27-run-windows-gaia-evaluation-on-the-selected-upstream-gpu-backend.md)
- **2026-07-27** — [Keep the GAIA evaluator out of desktop bundles](2026-07-27-keep-the-gaia-evaluator-out-of-desktop-bundles.md)
- **2026-07-27** — [Evaluate the Rust Agent sequentially on gated GAIA validation](2026-07-27-evaluate-the-rust-agent-sequentially-on-gated-gaia-validation.md)
- **2026-07-24** — [Schedule Agent batches by resource class](2026-07-24-schedule-agent-batches-by-resource-class.md)
- **2026-07-24** — [Route live Agent messages by their originating thread](2026-07-24-route-live-agent-messages-by-their-originating-thread.md)
- **2026-07-24** — [Let users revoke or downgrade Agent folder access](2026-07-24-let-users-revoke-or-downgrade-agent-folder-access.md)
- **2026-07-24** — [Frame Gemma 4 Agent turns with native reasoning channels](2026-07-24-frame-gemma-4-agent-turns-with-native-reasoning-channels.md)
- **2026-07-24** — [Constrain and bound Agent tool-call generation](2026-07-24-constrain-and-bound-agent-tool-call-generation.md)
- **2026-07-24** — [Connect editable Agent folders per thread](2026-07-24-connect-editable-agent-folders-per-thread.md)
- **2026-07-23** — [Reveal Agent workspace files only when content exists](2026-07-23-reveal-agent-workspace-files-only-when-content-exists.md)
- **2026-07-23** — [Repair malformed Windows verbatim paths before Agent tool execution](2026-07-23-repair-malformed-windows-verbatim-paths-before-agent-tool.md)
- **2026-07-23** — [Remember exact Agent approvals globally](2026-07-23-remember-exact-agent-approvals-globally.md)
- **2026-07-23** — [Finish Windows Agent hardening: in-process text tools, native trash, test harness](2026-07-23-finish-windows-agent-hardening-in-process-text-tools-native.md)
- **2026-07-23** — [Fail closed before destructive Agent filesystem operations](2026-07-23-fail-closed-before-destructive-agent-filesystem-operations.md)
- **2026-07-23** — [Animate Agent workspace panels like the primary sidebar](2026-07-23-animate-agent-workspace-panels-like-the-primary-sidebar.md)
- **2026-07-22** — [Upload Agent skills from portable files](2026-07-22-upload-agent-skills-from-portable-files.md)
- **2026-07-22** — [Expose the original absolute path of Agent file attachments](2026-07-22-expose-the-original-absolute-path-of-agent-file-attachments.md)
- **2026-07-22** — [Edit, export, and launch Agent skills from the Skills page](2026-07-22-edit-export-and-launch-agent-skills-from-the-skills-page.md)
- **2026-07-22** — [Align Agent context budgeting with Atomic Agent](2026-07-22-align-agent-context-budgeting-with-atomic-agent.md)
- **2026-07-21** — [Preload explicitly selected Agent skills](2026-07-21-preload-explicitly-selected-agent-skills.md)
- **2026-07-21** — [Author and import custom Agent skills in the Skills UI](2026-07-21-author-and-import-custom-agent-skills-in-the-skills-ui.md)
- **2026-07-21** — [Add global SKILL.md capabilities to Agent mode](2026-07-21-add-global-skill-md-capabilities-to-agent-mode.md)
- **2026-07-20** — [Stage Agent attachments and isolate image analysis from the agent slot](2026-07-20-stage-agent-attachments-and-isolate-image-analysis-from-the.md)
- **2026-07-20** — [Keep the Agent preview panel structurally stable](2026-07-20-keep-the-agent-preview-panel-structurally-stable.md)
- **2026-07-20** — [Compress verbose Agent observations only at the session boundary](2026-07-20-compress-verbose-agent-observations-only-at-the-session-boundary.md)
- **2026-07-20** — [Add a scoped three-column workspace to Agent threads](2026-07-20-add-a-scoped-three-column-workspace-to-agent-threads.md)
- **2026-07-17** — [Return structured web search results and bounded page extracts](2026-07-17-return-structured-web-search-results-and-bounded-page-extracts.md)
- **2026-07-17** — [Preserve thread execution mode during regeneration](2026-07-17-preserve-thread-execution-mode-during-regeneration.md)
- **2026-07-17** — [Make each Agent thread a durable session and recover invalid tool batches](2026-07-17-make-each-agent-thread-a-durable-session-and-recover-invalid.md)
- **2026-07-17** — [Make Agent tool contracts bounded and truthful](2026-07-17-make-agent-tool-contracts-bounded-and-truthful.md)
- **2026-07-17** — [Give Agent an explicit empty-directory tool](2026-07-17-give-agent-an-explicit-empty-directory-tool.md)
- **2026-07-17** — [Collapse Agent, tool, and MCP traces into one compact activity block](2026-07-17-collapse-agent-tool-and-mcp-traces-into-one-compact-activity.md)
- **2026-07-16** — [Test the Rust agent deterministically and keep model acceptance local](2026-07-16-test-the-rust-agent-deterministically-and-keep-model-acceptance.md)
- **2026-07-16** — [Secure iteration 1b agent tools with run-scoped approvals](2026-07-16-secure-iteration-1b-agent-tools-with-run-scoped-approvals.md)
- **2026-07-16** — [Bind the agent approval policy to its thread](2026-07-16-bind-the-agent-approval-policy-to-its-thread.md)

## Speculative decoding — MTP / DFlash / EAGLE-3 / NextN (19)

- **2026-12-29** — [Find local GGUF drafts for every upstream DFlash target](2026-12-29-upstream-dflash-local-files.md)

- **2026-12-29** — [Reuse Muse Glimmer 1.5 DFlash2 drafts with upstream llama.cpp](2026-12-29-muse-llamacpp-dflash2.md)

- **2026-09-30** — [Accept embedded MTP on every upstream MTP architecture](2026-09-30-accept-embedded-mtp-on-every-upstream-mtp-architecture.md)
- **2026-07-13** — [Offer every published Atomic Chat DFlash GGUF to `llamacpp-upstream`](2026-07-13-offer-every-published-atomic-chat-dflash-gguf-to-llamacpp.md)
- **2026-07-13** — [Force greedy sampling for `llamacpp-upstream` DFlash requests](2026-07-13-force-greedy-sampling-for-llamacpp-upstream-dflash-requests.md)
- **2026-07-13** — [Detect embedded Qwen MTP from canonical GGUF metadata](2026-07-13-detect-embedded-qwen-mtp-from-canonical-gguf-metadata.md)
- **2026-07-13** — [Default upstream DFlash downloads to Atomic Chat Q8_0 for every target quantization](2026-07-13-default-upstream-dflash-downloads-to-atomic-chat-q8-0-for-every.md)
- **2026-07-13** — [Apply a request-local throughput profile whenever `llamacpp-upstream` DFlash is enabled](2026-07-13-apply-a-request-local-throughput-profile-whenever-llamacpp.md)
- **2026-07-10** — [Probe `llamacpp-upstream` DFlash support and reject mislabeled bundled binaries](2026-07-10-probe-llamacpp-upstream-dflash-support-and-reject-mislabeled.md)
- **2026-07-10** — [Pin `llamacpp-upstream` DFlash drafts converted for mainline llama.cpp](2026-07-10-pin-llamacpp-upstream-dflash-drafts-converted-for-mainline.md)
- **2026-07-10** — [Let users choose the `llamacpp-upstream` DFlash draft quantization before download](2026-07-10-let-users-choose-the-llamacpp-upstream-dflash-draft.md)
- **2026-07-10** — [Isolate `llamacpp-upstream` DFlash requests from tools and preserve model settings on restart](2026-07-10-isolate-llamacpp-upstream-dflash-requests-from-tools-and.md)
- **2026-06-15** — [Reset the global `llamacpp-upstream` MTP toggle on active-model change so it can't stay "on" for a non-MTP model (ATO-54)](2026-06-15-reset-the-global-llamacpp-upstream-mtp-toggle-on-active-model.md)
- **2026-06-10** — [Gate the global `mtp` flag on per-model capability at load time so non-MTP models can't be bricked by a stale toggle (ATO-122)](2026-06-10-gate-the-global-mtp-flag-on-per-model-capability-at-load-time.md)
- **2026-06-10** — [Fix the two real model-load bugs under the Sentry retry-loop noise: resolve the `latest/<backend>` sentinel before load (ATO-124) + reactive MTP-disable fallback (ATO-125)](2026-06-10-fix-the-two-real-model-load-bugs-under-the-sentry-retry-loop.md)
- **2026-06-08** — [Add Gemma 4 MTP speculative decoding to `llamacpp-upstream` via a separate draft head (PR #23398; closes ATO-88 head 2)](2026-06-08-add-gemma-4-mtp-speculative-decoding-to-llamacpp-upstream-via-a.md)
- **2026-06-03** — [Expand the MLX DFlash draft registry to the full z-lab collection (incl. Gemma 4) and fix the broken sharded Kimi-K2.5 entry](2026-06-03-expand-the-mlx-dflash-draft-registry-to-the-full-z-lab.md)
- **2026-06-02** — [Sync `AtomicBot-ai/mlx-vlm` fork to upstream v0.6.0 and surface a third speculative drafter family (EAGLE-3) + Qwen / DeepSeek-V4 MTP](2026-06-02-sync-atomicbot-ai-mlx-vlm-fork-to-upstream-v0-6-0-and-surface-a.md)
- **2026-06-02** — [Fix MTP speculative rollback crash on Gemma 4 + DeepSeek-V4 (`'list' object has no attribute 'max'`)](2026-06-02-fix-mtp-speculative-rollback-crash-on-gemma-4-deepseek-v4-list.md)

## MLX / mlx-vlm backend (8)

- **2026-07-22** — [Keep Gemma 4 Unified checkpoints on the multimodal MLX path](2026-07-22-keep-gemma-4-unified-checkpoints-on-the-multimodal-mlx-path.md)
- **2026-07-14** — [Route text-only MLX checkpoints by embodied weights and keep failed loads off the session-map lock (ATO-295)](2026-07-14-route-text-only-mlx-checkpoints-by-embodied-weights-and-keep.md)
- **2026-06-15** — [Raise the MLX default load context to `min(train-max, 16384)` + surface a clear context-overflow message instead of raw "Error generating response" (ATO-170)](2026-06-15-raise-the-mlx-default-load-context-to-min-train-max-16384.md)
- **2026-06-08** — [Honor `generation_config.json::suppress_tokens` and install a Gemma chat-template fallback in the `mlx-vlm` server (ATO-88 head 1, second follow-up)](2026-06-08-honor-generation-config-json-suppress-tokens-and-install-a.md)
- **2026-06-08** — [Hide base (non-`-it`) Gemma 4 MLX models from Hub + recommend the `-it` variants (ATO-88 head 1, fourth follow-up)](2026-06-08-hide-base-non-it-gemma-4-mlx-models-from-hub-recommend-the-it.md)
- **2026-06-08** — [Cherry-pick mlx-vlm #1288 into the fork to fix Gemma 4 12B MLX garbled generation (ATO-88 head 1 follow-up)](2026-06-08-cherry-pick-mlx-vlm-1288-into-the-fork-to-fix-gemma-4-12b-mlx.md)
- **2026-06-05** — [Port `gemma4_unified` (+ vision fixes) into the `mlx-vlm` fork so Gemma 4 12B loads under MLX (ATO-88, head 1)](2026-06-05-port-gemma4-unified-vision-fixes-into-the-mlx-vlm-fork-so-gemma.md)
- **2026-06-02** — [Surface MLX KV-cache quantization (TurboQuant / uniform) as a provider setting](2026-06-02-surface-mlx-kv-cache-quantization-turboquant-uniform-as-a.md)

## llama.cpp providers & backend selection (57)

- **2026-11-04** — [Share one model start, and never stop a model a request is using](2026-11-04-share-one-model-start-and-hold-models-in-use.md) — joined starts, request holds, mismatch prompt after the turn, disk-checked download admission, 127.0.0.1 for engines.
- **2026-10-26** — [Show the context llama.cpp fitted, not the one the load asked for](2026-10-26-show-the-context-llama-cpp-fitted-not-the-one-asked-for.md)
- **2026-10-13** — [Bundle the upstream llama.cpp release the pinned core would choose](2026-10-13-bundle-the-upstream-release-the-pinned-core-would-choose.md) — supersedes the bundled-tag rule of 2026-08-12 and the extension baseline of 2026-08-13.
- **2026-10-08** — [Take engine versions from the core, and update and switch engine builds only through it](2026-10-08-take-engine-versions-from-the-core-and-update-through-it.md) — supersedes the 2026-07-01 hot-swap ordering record; refines 2026-09-14 (offers come from the core).
- **2026-10-06** — [Show PrismML only where it has a build, and say what its engine is for until it is installed](2026-10-06-show-prismml-where-it-has-a-build-and-onboard-its-engine.md)
- **2026-10-05** — [Run Bonsai on PrismML's llama.cpp as a third provider, set up from the Hub](2026-10-05-run-bonsai-on-prismml-llamacpp-as-a-third-provider.md)
- **2026-09-30** — [Stop offering Concurrent Mode](2026-09-30-stop-offering-concurrent-mode.md)
- **2026-09-18** — [Honour "Ignore SSL certificates" for proxied plugin requests](2026-09-18-honour-ignore-ssl-for-proxied-plugin-requests.md)
- **2026-09-18** — [Preserve the resolved backend during provider settings writes](2026-09-18-preserve-resolved-backend-during-settings-writes.md)

- **2026-09-17** — [Recover an installed upstream backend before waiting for the catalog](2026-09-17-recover-installed-upstream-backend-before-catalog-wait.md)
- **2026-09-16** — [Bound the model load's wait on backend configuration, then load from disk](2026-09-16-bound-the-model-load-wait-on-backend-configuration.md)
- **2026-09-14** — [Ask before updating an inference engine](2026-09-14-ask-before-updating-an-inference-engine.md)
- **2026-09-14** — [One GPU VRAM floor for every OS](2026-09-14-one-gpu-vram-floor-for-every-os.md)
- **2026-08-21** — [Gate CUDA 13 on NVIDIA compute capability, not the driver version alone](2026-08-21-gate-cuda-13-on-nvidia-compute-capability-not-driver-alone.md)
- **2026-08-19** — [Disable the TurboQuant `llamacpp` provider by default on fresh installs](2026-08-19-disable-the-turboquant-provider-by-default-on-fresh-installs.md)
- **2026-08-14** — [Keep the engine version out of the `latest/` sentinel trap](2026-08-14-keep-the-engine-version-out-of-the-latest-sentinel-trap.md)
- **2026-08-13** — [Apply the detected backend tier at startup for `llamacpp-upstream`](2026-08-13-apply-the-detected-backend-tier-at-startup-for-upstream.md)
- **2026-08-13** — [Generate the upstream offline baseline from the manifest](2026-08-13-generate-the-upstream-offline-baseline-from-the-manifest.md)
- **2026-08-12** — [Update upstream llama.cpp at runtime on macOS too](2026-08-12-update-upstream-llama-cpp-at-runtime-on-macos-too.md)
- **2026-08-12** — [List every runnable build in the engine version dropdown](2026-08-12-list-every-runnable-build-in-the-engine-version-dropdown.md)
- **2026-08-12** — [Follow the atomic-chat-conf manifest tag for upstream llama.cpp](2026-08-12-follow-the-atomic-chat-conf-manifest-tag-for-upstream-llama-cpp.md)
- **2026-08-05** — [Resolve TurboQuant engines from a dynamic stable-release index instead of a pinned conf revision](2026-08-05-resolve-turboquant-engines-from-a-dynamic-stable-release-index.md)
- **2026-08-05** — [Expose version-gated reasoning preservation and direct llama-server arguments](2026-08-05-expose-version-gated-reasoning-preservation-and-direct-llama-server-arguments.md)
- **2026-07-31** — [Reconcile the TurboQuant release tag automatically on app update](2026-07-31-reconcile-turboquant-release-tag-automatically-on-app-update.md)
- **2026-07-31** — [Adopt unified TurboQuant release tags and expand the Linux backend matrix to CUDA/ROCm](2026-07-31-adopt-unified-turboquant-releases-and-expand-linux-backends.md)
- **2026-07-30** — [Cache optimal backends for chat upgrade prompts](2026-07-30-cache-optimal-backends-for-chat-upgrade-prompts.md)
- **2026-07-29** — [Repair TurboQuant Windows CUDA backends missing cudart by copying from an installed upstream CUDA bin or downloading the ggml-org companion](2026-07-29-repair-turboquant-windows-cuda-missing-cudart-via-upstream-copy-or-ggml-org-companion.md)
- **2026-07-29** — [Mirror the hot-swap persist-before-unload order into the TurboQuant `llamacpp` provider and lock both orders down with tests](2026-07-29-mirror-the-hot-swap-persist-before-unload-order-into-turboquant.md)
- **2026-07-29** — [Derive the actually-used device from llama-server startup logs, not `--list-devices`](2026-07-29-derive-the-actually-used-device-from-llama-server-startup-logs.md)
- **2026-07-24** — [Use hosted Exa as the Agent's primary web backend](2026-07-24-use-hosted-exa-as-the-agent-s-primary-web-backend.md)
- **2026-07-23** — [Bound Windows GPU detection and bypass it in fast development](2026-07-23-bound-windows-gpu-detection-and-bypass-it-in-fast-development.md)
- **2026-07-14** — [Bundle every upstream Windows DLL, repair incomplete installs, and isolate provider backend preferences (ATO-294)](2026-07-14-bundle-every-upstream-windows-dll-repair-incomplete-installs.md)
- **2026-07-07** — [Make llama-server readiness detection version-independent (log-line broadening + `/health` HTTP poll) in both `llamacpp-upstream` and `llamacpp` (turboquant) plugins](2026-07-07-make-llama-server-readiness-detection-version-independent-log.md)
- **2026-07-01** — [Fix `llamacpp-upstream` hot-swap race: persist `version_backend` _before_ unloading, not after (Windows "optimal backend selected but still running on CPU" bug)](2026-07-01-fix-llamacpp-upstream-hot-swap-race-persist-version-backend.md)
- **2026-06-26** — [Fix Linux/Vulkan GPU backend 404 → infinite spinner when manifest tag is stale or CDN asset is missing (ATO-233)](2026-06-26-fix-linux-vulkan-gpu-backend-404-infinite-spinner-when-manifest.md)
- **2026-06-24** — [Add a "Find optimal backend" button + a once-ever post-first-launch popup to the TurboQuant `llamacpp` provider on Windows/Linux (clean-id optimal detection, provider-aware `useBackendUpdater`)](2026-06-24-add-a-find-optimal-backend-button-a-once-ever-post-first-launch.md)
- **2026-06-23** — [Ship the TurboQuant `llamacpp` provider on Windows + Linux as a second provider (side-by-side with `llamacpp-upstream`), resolving the backend index from a static `atomic-chat-conf` turboquant manifest (per-backend tag) and downloading GPU variants at runtime from the `AtomicBot-ai/atomic-llama-cpp-turboquant` releases CDN](2026-06-23-ship-the-turboquant-llamacpp-provider-on-windows-linux-as-a.md)
- **2026-06-17** — [Resolve the `llamacpp-upstream` backend _index_ from a static `atomic-chat-conf` manifest (raw.githubusercontent.com) instead of the rate-limited `api.github.com` (ATO-199)](2026-06-17-resolve-the-llamacpp-upstream-backend-index-from-a-static.md)
- **2026-06-17** — [Recover the poisoned Metal backend + surface a clear OOM message after a GPU compute error, instead of retrying 3× into a dead backend (ATO-197)](2026-06-17-recover-the-poisoned-metal-backend-surface-a-clear-oom-message.md)
- **2026-06-16** — [Treat empty/incomplete `llamacpp-upstream` backend folders as not-installed, fall back to a compatible installed backend on load, and sweep orphan folders at startup (ATO-179)](2026-06-16-treat-empty-incomplete-llamacpp-upstream-backend-folders-as-not.md)
- **2026-06-16** — [Tiered graceful backend fallback when a pinned `llamacpp-upstream` tag 404s / the ggml-org release stream is unreachable (ATO-178; extends ATO-179)](2026-06-16-tiered-graceful-backend-fallback-when-a-pinned-llamacpp.md)
- **2026-06-16** — [Port the runtime CUDA-family resolution into the Windows build scripts so `make dev-windows` / `download:bin` stop 404ing on a hardcoded `win-cuda-13.1` minor (ATO-174, build side)](2026-06-16-port-the-runtime-cuda-family-resolution-into-the-windows-build.md)
- **2026-06-16** — [Fail fast with a clear "CPU not supported" message when loading a CPU backend on an x86 CPU without AVX (ATO-185)](2026-06-16-fail-fast-with-a-clear-cpu-not-supported-message-when-loading-a.md)
- **2026-06-15** — [Stop the `llamacpp-upstream` auto-upgrade from wiping turboquant backends (point cleanup at the provider's own tree) + recover the bundled macOS turboquant backend if missing (ATO-153)](2026-06-15-stop-the-llamacpp-upstream-auto-upgrade-from-wiping-turboquant.md)
- **2026-06-15** — [Stop "Find optimal backend" from silently degrading to CPU when the ggml-org release stream is unreachable (ATO-161) + de-hardcode the Windows CUDA minor to a family id (ATO-174)](2026-06-15-stop-find-optimal-backend-from-silently-degrading-to-cpu-when.md)
- **2026-06-15** — [Migrate the stale macOS `llamacpp` default to `llamacpp-upstream` for pre-ATO-116 profiles (ATO-136)](2026-06-15-migrate-the-stale-macos-llamacpp-default-to-llamacpp-upstream.md)
- **2026-06-12** — [Force the model-status dot green while a llama.cpp model is running (drop the misleading "doesn't work on your device" red)](2026-06-12-force-the-model-status-dot-green-while-a-llama-cpp-model-is.md)
- **2026-06-11** — [Surface a user-selectable K/V cache type dropdown on the upstream `llamacpp-upstream` provider (standard types only)](2026-06-11-surface-a-user-selectable-k-v-cache-type-dropdown-on-the.md)
- **2026-06-09** — [Text-only fallback in the TurboQuant `llamacpp` provider on unsupported multimodal projector (Gemma 4 12B unified `gemma4uv`/`gemma4ua`)](2026-06-09-text-only-fallback-in-the-turboquant-llamacpp-provider-on.md)
- **2026-06-08** — [Windows: fix clean-install config persistence (ATO-107), de-hardcode the CUDA-13 minor (ATO-105), and harden onboarding hardware detection against hangs (ATO-104)](2026-06-08-windows-fix-clean-install-config-persistence-ato-107-de.md)
- **2026-06-05** — [Resolve the `latest/<backend>` sentinel before download + fix "Install from file" on Windows/Linux `llamacpp-upstream` (ATO-95)](2026-06-05-resolve-the-latest-backend-sentinel-before-download-fix-install.md)
- **2026-06-05** — [Make the Windows release backend download asset-aware to beat the ggml-org "tag-marked-latest-before-asset-uploaded" race (ATO-95, CI)](2026-06-05-make-the-windows-release-backend-download-asset-aware-to-beat.md)
- **2026-06-04** — [Resolve Windows CUDA-13 backend minor dynamically in `llamacpp-upstream`](2026-06-04-resolve-windows-cuda-13-backend-minor-dynamically-in-llamacpp.md)
- **2026-05-27** — [System Monitor falls back to NVML/Vulkan when `--list-devices` is empty; fix NVIDIA dup-log spam and the missing `refresh_system_info` ACL](2026-05-27-system-monitor-falls-back-to-nvml-vulkan-when-list-devices-is.md)
- **2026-05-26** — [Correct CUDA 13.1 driver gate to NVIDIA-documented `581.15` and add runtime `--list-devices` health-check as self-healing degrade for the Windows tier picker](2026-05-26-correct-cuda-13-1-driver-gate-to-nvidia-documented-581-15-and.md)
- **2026-05-22** — [Ship `janhq/llama.cpp` cudart DLLs with every Windows CUDA backend](2026-05-22-ship-janhq-llama-cpp-cudart-dlls-with-every-windows-cuda-backend.md)
- **2026-05-19** — [Windows uses upstream `ggml-org/llama.cpp`, not the TurboQuant fork](2026-05-19-windows-uses-upstream-ggml-org-llama-cpp-not-the-turboquant-fork.md)

## Models, Hub & downloads (66)

- **2026-12-29** — [Use the installed atomic-engine verdict for Muse Glimmer tools](2026-12-29-atomic-engine-muse-tools.md)

- **2026-12-29** — [Gate NemoChonk Nano tools on the active atomic-engine build](2026-12-29-atomic-engine-nano-tools.md)

- **2026-12-29** — [Filter Nano and Muse weights before installing atomic-engine](2026-12-29-atomic-engine-nano-muse.md)

- **2026-12-24** — [Offer Flash Next through Strata on compatible CUDA PCs](2026-12-24-offer-flash-next-on-cuda.md)

- **2026-12-23** — [Offer Simple setup and embed Models Hub in desktop onboarding](2026-12-23-desktop-onboarding-modes.md)

- **2026-12-15** — [Retry identical public model files on ModelScope](2026-12-15-retry-public-model-files-on-modelscope.md)

- **2026-12-07** — [Curate three onboarding downloads per hardware tier](2026-12-07-curate-three-onboarding-downloads-per-tier.md)

- **2026-12-07** — [Grade GGUF download options by resident weight size](2026-12-07-grade-gguf-fit-by-resident-weights.md)
- **2026-12-04** — [Estimate GGUF memory from the tensors llama.cpp keeps resident](2026-12-04-estimate-gguf-resident-weights.md)

- **2026-11-11** — [Check the resolved Foundry model's runtime requirement before transfer](2026-11-11-check-foundry-model-runtime-before-transfer.md)
- **2026-11-11** — [Wait for Foundry accelerator preparation](2026-11-11-wait-for-foundry-accelerator-preparation.md)

- **2026-11-09** — [Offer FastFlowLM in the Model Hub, outside onboarding](2026-11-09-offer-fastflowlm-in-the-hub-only.md) — remove onboarding FLM offers and restore the registered engine/format in Hub filters.

- **2026-11-09** — [Keep onboarding model-first and install the model's engine](2026-11-09-keep-onboarding-model-first.md) — remove the engine picker, retain model choices, and install/check FLM before downloading a model.

- **2026-11-09** — [Preserve FastFlowLM desktop handoff invariants](2026-11-09-preserve-fastflowlm-desktop-handoff-invariants.md) — independent settings, serialized discovery, source-bound catalogs, engine-scoped onboarding and terminal authorization.

- **2026-11-09** — [Acknowledge FastFlowLM maintenance before finalizing](2026-11-09-acknowledge-fastflowlm-maintenance-before-finalizing.md) — recover rollback guards, publish same-digest replacements and inherit engine launch settings.

- **2026-11-09** — [Install FastFlowLM models in the desktop](2026-11-09-install-fastflowlm-models-in-the-desktop.md) — shared catalog/SDK builders, durable desktop-owned downloads, maintenance recovery and separate NPU residency.

- **2026-11-05** — [Discover GenieX bundles in Qualcomm releases](2026-11-05-discover-geniex-qualcomm-bundles.md)

- **2026-11-04** — [Retry locked download renames and measure free space at the destination](2026-11-04-retry-locked-download-renames-and-measure-space-at-the-destination.md) — Windows lock retries (~10 s), free space at the destination plus max(512 MiB, 2%), `disk_fs_limit` for FAT32.
- **2026-10-26** — [Count a task's finished files on resume, and reopen a connection that only trickles](2026-10-26-count-finished-files-on-resume-and-reopen-trickling-connections.md)
- **2026-10-22** — [Run LiteRT-LM through the core; download its models from Hugging Face in the app](2026-10-22-run-litert-lm-through-the-core-and-download-its-models-in-the-app.md)
- **2026-10-22** — [Step the Hub toolbar down by its own width, search first](2026-10-22-step-the-hub-toolbar-down-by-its-own-width.md)
- **2026-10-22** — [Name Downloads rows by their model, with the quant apart](2026-10-22-name-downloads-rows-by-model-with-the-quant-apart.md)
- **2026-10-21** — [Bring interrupted model downloads back after a relaunch, paused](2026-10-21-bring-interrupted-model-downloads-back-after-a-relaunch.md)
- **2026-10-21** — [List and remove download leftovers on the Downloads page](2026-10-21-list-and-remove-download-leftovers-on-the-downloads-page.md)
- **2026-10-16** — [Run Foundry Local through the core; download its models in the app](2026-10-16-run-foundry-local-through-the-core-and-download-its-models-in-the-app.md)
- **2026-10-15** — [Download Bonsai with the app's own downloader, not the core's model setup](2026-10-15-download-bonsai-with-the-apps-own-downloader.md)
- **2026-10-12** — [Open a linked safetensors repository as a managed checkpoint](2026-10-12-open-a-linked-safetensors-repository-as-a-managed-checkpoint.md)
- **2026-10-06** — [List Bonsai models under a PrismML format in the Hub, and install the engine from its row](2026-10-06-list-bonsai-models-under-a-prismml-format-in-the-hub.md)
- **2026-10-06** — [List PrismML model setups in the download panel, and set a deleted Bonsai up again](2026-10-06-list-prismml-model-setups-in-the-download-panel.md)
- **2026-10-03** — [Choose TensorRT-LLM models in the Model Hub, as its third format](2026-10-03-choose-tensorrt-llm-models-in-the-model-hub.md)
- **2026-10-07** — [Download embedding models in the Hub and serve them over the API](2026-10-07-download-embedding-models-in-the-hub-and-serve-them-over-the-api.md)
- **2026-10-08** — [Say how embedding models load, list llama.cpp ones in the Hub, and copy runnable examples](2026-10-08-say-how-embedding-models-load-and-copy-runnable-examples.md)
- **2026-10-06** — [Offer stock llama.cpp decision models, each on the page of the engine that runs it](2026-10-06-offer-stock-llamacpp-decision-models-on-the-llamacpp-page.md)
- **2026-10-01** — [Download decision models in the Hub, run them on the TurboQuant page](2026-10-01-download-decision-models-in-the-hub-and-run-them-on-the-turboquant-page.md)
- **2026-09-29** — [List image and video models in the Hub, from the curated catalog only](2026-09-29-list-image-and-video-models-in-the-hub.md)
- **2026-09-29** — [Fetch large files over several connections, and give up on quiet ones](2026-09-29-fetch-large-files-over-several-connections-and-give-up-on-quiet-ones.md)
- **2026-09-16** — [Check disk space before a download starts](2026-09-16-check-disk-space-before-a-download-starts.md)
- **2026-09-16** — [Explain why images need a vision model, and offer the ones that run here](2026-09-16-explain-why-images-need-a-vision-model.md)
- **2026-09-15** — [List the rest of Hugging Face under the picks, in its trending order, a page at a time](2026-09-15-list-the-rest-of-hugging-face-under-the-picks.md)
- **2026-09-11** — [One rule keeps speculative-decoding heads out of both model import paths (ATO-523)](2026-09-11-one-rule-keeps-speculative-heads-out-of-both-model-import-paths.md)
- **2026-08-19** — [Do not preload a model on startup](2026-08-19-do-not-preload-a-model-on-startup.md)
- **2026-08-19** — [Offer a low-spec model tier in onboarding](2026-08-19-offer-a-low-spec-model-tier-in-onboarding.md)
- **2026-08-19** — [Delete only what a failed download wrote](2026-08-19-delete-only-what-a-failed-download-wrote.md)
- **2026-08-18** — [Delete an installed model from the Hub download panel](2026-08-18-delete-an-installed-model-from-the-hub-download-panel.md)
- **2026-08-14** — [Build the Hub "Installed on this device" list from the provider registry](2026-08-14-build-the-hub-installed-filter-from-the-provider-registry.md)
- **2026-08-14** — [Recommend our own Gemma 4 E2B build in onboarding](2026-08-14-recommend-our-own-gemma-4-e2b-build-in-onboarding.md)
- **2026-08-14** — [Open the Hub recommendations with a promoted head ahead of the family grouping](2026-08-14-open-the-hub-recommendations-with-a-promoted-head.md)
- **2026-08-14** — [Restrict the local-model scan to text-generation models](2026-08-14-restrict-the-local-model-scan-to-text-generation-models.md)
- **2026-08-12** — [Gate Hub fuzzy search by term length and drop the Jan name filter](2026-08-12-gate-hub-fuzzy-search-by-term-length-and-drop-the-jan-name-filter.md)
- **2026-08-07** — [Take Recommended capability badges from the staff-picks manifest](2026-08-07-take-recommended-capability-badges-from-the-staff-picks-manifest.md)
- **2026-08-07** — [Let onboarding time out into the chat and recommend two GGUF models](2026-08-07-let-onboarding-time-out-into-the-chat-and-recommend-two-gguf.md)
- **2026-08-06** — [Serve Hub staff picks from a separate manifest and rebuild /hub as a split view](2026-08-06-serve-hub-staff-picks-from-a-separate-manifest-and-split-view.md)
- **2026-08-03** — [Repair mis-named MLX shards in place on load](2026-08-03-repair-mis-named-mlx-shards-in-place-on-load.md)
- **2026-08-03** — [Store MLX weight shards under their Hub filenames](2026-08-03-store-mlx-weight-shards-under-their-hub-filenames.md)
- **2026-07-31** — [Store model catalog snapshots in IndexedDB](2026-07-31-store-model-catalog-snapshots-in-indexeddb.md)
- **2026-07-14** — [Resume interrupted model downloads from verified persisted offsets](2026-07-14-resume-interrupted-model-downloads-from-verified-persisted.md)
- **2026-06-16** — [Validate the model/mmproj GGUF (presence + size) before load so a missing/partial download fails fast with an actionable, classified error (ATO-187)](2026-06-16-validate-the-model-mmproj-gguf-presence-size-before-load-so-a.md)
- **2026-06-16** — [Raise the model-load readiness timeout to a 30-min floor so large/cold-storage loads aren't cut off at 600s (ATO-188, MODEL_LOAD_TIMED_OUT)](2026-06-16-raise-the-model-load-readiness-timeout-to-a-30-min-floor-so.md)
- **2026-06-12** — [Make the Hub download in-progress state a button-shaped "pill" and surface the title-bar download indicator (auto-open + pulse)](2026-06-12-make-the-hub-download-in-progress-state-a-button-shaped-pill.md)
- **2026-06-12** — [Fix variant-row height jump on the Hub model-card page by giving the in-progress download the same pill button as the rest of the Hub](2026-06-12-fix-variant-row-height-jump-on-the-hub-model-card-page-by.md)
- **2026-06-11** — [Quiet the top-10 Sentry desktop anomalies: telemetry hygiene (downgrade/throttle/dedup) + two real fixes (sharded GGUF 8.3 path, native-crash classification)](2026-06-11-quiet-the-top-10-sentry-desktop-anomalies-telemetry-hygiene.md)
- **2026-06-11** — [Add pause/resume for model downloads in the global Download popover (ATO-154)](2026-06-11-add-pause-resume-for-model-downloads-in-the-global-download.md)
- **2026-06-10** — [Add the LiquidAI (LFM) family logo to the Hub model-logo system + render monochrome brand marks via a theme-safe CSS mask (ATO-138)](2026-06-10-add-the-liquidai-lfm-family-logo-to-the-hub-model-logo-system.md)
- **2026-06-09** — [Extend the PostHog telemetry channel with hardware super-properties, model download/load events, and an api_server_request error breakdown (ATO-108: ATO-111 + ATO-109 + ATO-112)](2026-06-09-extend-the-posthog-telemetry-channel-with-hardware-super.md)
- **2026-06-08** — [Use the Gemma 4 `<|turn>` unified chat template (not Gemma 3's) for `gemma4_unified` + stop on `<turn|>` (ATO-88 head 1, third follow-up)](2026-06-08-use-the-gemma-4-turn-unified-chat-template-not-gemma-3-s-for.md)
- **2026-06-04** — [Recover from unsupported multimodal projector (`gemma4a`) by falling back to text-only instead of crashing the load (issue #44)](2026-06-04-recover-from-unsupported-multimodal-projector-gemma4a-by.md)
- **2026-05-27** — [Replace `janhq/model-catalog` + Fuse.js with curated `AtomicBot-ai/atomic-chat-model-catalog` and a pre-built MiniSearch index](2026-05-27-replace-janhq-model-catalog-fuse-js-with-curated-atomicbot-ai.md)

## Local API server & OpenAI compatibility (26)

- **2026-12-23** — [Stop the Local API Server after unloading its last model](2026-12-23-stop-server-after-last-model-unload.md)

- **2026-12-21** — [Keep Server Activity details under user control](2026-12-21-server-activity-selection.md)

- **2026-12-16** — [Replace ChatGPT request adaptation in both clients](2026-12-16-replace-chatgpt-request-adaptation.md)

- **2026-11-26** — [Use the OpenAI-compatible tool default for custom endpoints](2026-11-26-default-tool-calls-for-custom-endpoints.md)

- **2026-11-09** — [Write a connected agent's model change without a toast](2026-11-09-write-a-connected-agents-model-change-without-a-toast.md) — configs still follow the served model, but "Connected tools now use …" is gone; the switch dialog and the restart toasts say it. Supersedes the toast of 2026-11-03.
- **2026-11-09** — [Ask before a model switch restarts running agents](2026-11-09-ask-before-a-model-switch-restarts-running-agents.md) — a switch to another model (local or cloud) while agents Atomic Chat opened still run asks first; No cancels it, Yes stops those agents, switches and opens them again through Connect with a fresh conversation. Supersedes in part 2026-11-03 (keep connected agents on the served model).
- **2026-11-03** — [Connect agents with their window, launch-only environment, and give them back on Disconnect](2026-11-03-connect-agents-with-their-window-and-give-them-back-on-disconnect.md) — every writer gets the served window and an output cap; Connect grows the model to the agent's minimum; no user-wide env (launch-only for Goose, OpenHands, Copilot, Poolside, Muse); a `.atomic-chat-backup.json` sidecar per config and `disconnect_agent` for every agent; registry PATH, `-ExecutionPolicy Bypass`, npm `--allow-scripts`, WSL-only agents not connected.
- **2026-11-03** — [Start the Local API Server at launch with the model it served last](2026-11-03-start-the-local-api-server-at-launch-with-its-last-model.md) — "Start automatically" loads `lastServerModels[0]` (else the default) as Start does, whatever "Preload last used model" says; Connect loads it first on a running server without it. Supersedes in part 2026-10-21 and the server side of 2026-08-19.
- **2026-11-03** — [Keep connected agents on the model the server serves](2026-11-03-keep-connected-agents-on-the-model-the-server-serves.md) — every change of the served model rewrites each connected agent's config and says to restart a running one.
- **2026-11-03** — [Say Connected only after an agent's first request, and launch agents from a script](2026-11-03-say-connected-only-after-an-agents-first-request.md) — Not installed → Installed → Configured → Opened → Connected; Connect re-detects the install and grows the window to the agent's minimum; 0700 launcher script, Terminal window reuse, Linux terminal discovery.
- **2026-10-26** — [Keep the Activity log live while no Server page is open, and say why a request has no text](2026-10-26-keep-the-activity-log-live-and-say-why-a-request-has-no-text.md)
- **2026-10-23** — [Stop an idle server at the first-run endpoint handoff](2026-10-23-stop-an-idle-server-at-the-first-run-endpoint-handoff.md) — supersedes in part 2026-10-21.
- **2026-10-21** — [The Local API Server routes a model id to the provider selected for it](2026-10-21-the-server-routes-a-model-id-to-the-provider-selected-for-it.md) — supersedes "remote wins over local" for ids the server page shows.
- **2026-10-21** — [Refuse the Local API Server as a custom endpoint](2026-10-21-refuse-the-local-api-server-as-a-custom-endpoint.md)
- **2026-10-21** — [Start the Local API Server at launch without a model](2026-10-21-start-the-local-api-server-at-launch-without-a-model.md) — supersedes the startup clauses of the 2026-08-19 and 2026-09-25 records.
- **2026-10-21** — [List unwatched Local API requests in Activity, without previews](2026-10-21-list-unwatched-api-requests-in-activity-without-previews.md)
- **2026-10-20** — [Turn the served models off with the server](2026-10-20-turn-the-served-models-off-with-the-server.md)
- **2026-10-08** — [Stop closes the local stream's connection in Rust](2026-10-08-stop-closes-the-local-stream-connection-in-rust.md)
- **2026-09-25** — [Raise the Local API Server for a resident image or video model](2026-09-25-raise-the-local-api-server-for-a-resident-image-or-video-model.md)
- **2026-09-19** — [Reload the served model when the API listener is recovered](2026-09-19-reload-the-served-model-when-the-api-listener-is-recovered.md)
- **2026-09-18** — [Bind the API inspector's emitter on the core event path](2026-09-18-bind-the-api-inspector-emitter-on-the-core-event-path.md)
- **2026-09-17** — [Expose the Local API Server through a bundled Cloudflare quick tunnel and on the LAN](2026-09-17-expose-the-local-api-server-through-a-cloudflare-tunnel-and-on-the-lan.md)
- **2026-09-11** — [Make starting the Local API Server idempotent (ATO-524)](2026-09-11-make-starting-the-local-api-server-idempotent.md)
- **2026-07-27** — [Reconcile remote providers before proxy-routed requests](2026-07-27-reconcile-remote-providers-before-proxy-routed-requests.md)
- **2026-07-15** — [Aggregate Local API Server request telemetry into three-minute summaries (ATO-297)](2026-07-15-aggregate-local-api-server-request-telemetry-into-three-minute.md)
- **2026-06-09** — [Make the Local API Server "Invalid host header" rejection actionable + fix Trusted Hosts field copy (ATO-118, scope I+II)](2026-06-09-make-the-local-api-server-invalid-host-header-rejection.md)

## Telemetry, crash reporting & error handling (19)

- **2026-12-06** — [Measure built-in Pi agent usage](2026-12-06-measure-pi-agent-usage.md)

- **2026-11-04** — [Explain a failed turn in words and keep the diagnostics behind Details](2026-11-04-explain-a-failed-turn-and-keep-diagnostics-behind-details.md) — one `TurnErrorCard`; raw text in a collapsed Details; a turn cut off by a settings-change restart says so.
- **2026-11-04** — [Classify loopback chat failures by transport kind, and report what the engine says on load](2026-11-04-classify-loopback-failures-by-transport-kind.md) — `[transport:<kind>]` from Rust, `engine_unreachable` / `engine_exited`, no fake `success`, load diag fields; `telemetry_schema` 4.
- **2026-11-30** — [Shorten completed tool calls on context overflow](2026-11-30-shorten-completed-tool-calls-on-context-overflow.md)
- **2026-11-04** — [Recover a failed local turn once, and grow the fitted context on GPU builds](2026-11-04-recover-a-failed-local-turn-once.md) — one auto-retry after a dropped engine without re-running tools; model-level `fit_ctx` growth; shorten history and retry.
- **2026-10-28** — [Wait for analytics readiness and recover onboarding assignments](2026-10-28-wait-for-analytics-readiness-and-recover-onboarding-assignments.md)

- **2026-10-23** — [Count Local API traffic as a first request in the onboarding experiment](2026-10-23-count-local-api-traffic-as-a-first-request-in-the-onboarding-experiment.md)
- **2026-10-23** — [Split new installs into three onboarding cohorts, drawn on the device and recorded in PostHog](2026-10-23-split-new-installs-into-three-onboarding-cohorts.md)
- **2026-10-22** — [Keep the analytics distinct id in settings.json, across a factory reset](2026-10-22-keep-the-analytics-distinct-id-in-settings-json.md)
- **2026-09-30** — [Run hardware probes off the UI thread](2026-09-30-run-hardware-probes-off-the-ui-thread.md)
- **2026-09-22** — [Tell the core "off" in a build that does not report](2026-09-22-tell-the-core-off-in-a-build-that-does-not-report.md)
- **2026-09-21** — [Tell the core the error-reporting consent, and leave local engine errors to it](2026-09-21-tell-the-core-the-error-reporting-consent-and-leave-local-engine-errors-to-it.md)
- **2026-09-14** — [Register the shared HTTP commands on mobile, and make a refused connection say so](2026-09-14-register-shared-http-commands-on-mobile-and-surface-network-failures.md)
- **2026-08-17** — [Rename the string `status` property that PostHog had globally typed numeric, which silently hid ~63k events](2026-08-17-rename-the-string-status-property-that-posthog-had-typed-numeric.md)
- **2026-08-17** — [Track LLM response outcomes (`chat_response_received`) and close the onboarding funnel's blind spots](2026-08-17-track-llm-response-outcomes-and-close-onboarding-funnel-gaps.md)
- **2026-08-03** — [Triage the Sentry backlog: fix real defects and stop reporting recoverable failures as crashes](2026-08-03-triage-the-sentry-backlog-fix-real-defects-and-stop.md)
- **2026-07-31** — [Use a valid ADL2 context for Windows AMD VRAM monitoring](2026-07-31-use-a-valid-adl2-context-for-windows-amd-vram-monitoring.md)
- **2026-06-11** — [ATO-135 (web-app slice): clear the stuck "Failed to load" toast on a successful load (ATO-63) + map classified engine errors to actionable messages (ATO-121)](2026-06-11-ato-135-web-app-slice-clear-the-stuck-failed-to-load-toast-on-a.md)
- **2026-06-10** — [Throttle crashloop `model_load` failure spam client-side; confirm `model_load.status` / api 404-noise are already-fixed-pending-rollout, not code bugs (ATO-130: ATO-133 + ATO-131 + ATO-132)](2026-06-10-throttle-crashloop-model-load-failure-spam-client-side-confirm.md)
- **2026-06-09** — [Add zero-PII Sentry crash/error tracking to both the React frontend and the Rust/Tauri desktop, gated behind `productAnalytic` (ATO-113)](2026-06-09-add-zero-pii-sentry-crash-error-tracking-to-both-the-react.md)

## Packaging, installers, autostart & platform policy (42)

- **2026-12-26** — [Keep the selected profile and rebuild incomplete desktop extensions](2026-12-26-recover-desktop-startup.md)
- **2026-12-24** — [Keep Agent turns and engine installs alive on Windows close](2026-12-24-windows-close-during-agent-and-engine-work.md)
- **2026-12-24** — [Check source provenance and preserve desktop contracts](2026-12-24-review-source-provenance.md)
- **2026-12-17** — [Check the merged tree and release candidate before shipping](2026-12-17-check-candidate-integrity.md)

- **2026-12-14** — [Announce new production releases in Discord](2026-12-14-announce-production-releases-in-discord.md)

- **2026-12-01** — [Defer desktop termination until owned processes stop](2026-12-01-defer-desktop-termination.md)

- **2026-11-24** — [Open Hugging Face model links on desktop](2026-11-24-open-hugging-face-model-links-on-desktop.md)
- **2026-11-10** — [Sign the Windows ARM64 build on the arm64 runner](2026-11-10-sign-windows-arm64-on-the-arm64-runner.md) — `build-windows-arm64` signs every PE through the same signCommand as x64 (`TAURI_WINDOWS_SIGNTOOL_PATH` points the bundler at signtool); the two x64 signing jobs are gone.
- **2026-11-10** — [Sign Windows builds with the Azure Key Vault key through GitHub OIDC](2026-11-10-sign-windows-builds-with-azure-key-vault.md) — AzureSignTool replaces DigiCert KeyLocker in every Windows signing step; jobs run in the `codesign` environment with `id-token: write`; `sign.ps1` fetches its token just in time inside `tauri build`. Supersedes the signing tool of 2026-10-22.
- **2026-11-06** — [Submit every published release to the Microsoft Store](2026-11-06-submit-published-releases-to-the-microsoft-store.md) — `msstore.yml`'s submit job points Partner Center at the uploaded installer, rewrites "What's new" and submits; it skips while another submission is in certification; `make release-prod` follows the run.
- **2026-10-30** — [Correct the Windows publisher without changing installation identity](2026-10-30-correct-windows-publisher-without-changing-install-identity.md)

- **2026-10-29** — [Host the Microsoft Store installer in its own bucket](2026-10-29-host-the-microsoft-store-installer-in-its-own-bucket.md) — `msstore.yml` copies each published release's `*_x64_msstore.exe` to `atomic-chat-downloads` on Hetzner (immutable, versioned, no redirect) for the Partner Center package URL.
- **2026-10-27** — [Ship only upstream llama.cpp in the installer](2026-10-27-ship-only-upstream-llama-cpp-in-the-installer.md) — MLX and TurboQuant install through the core on demand; no `jan-cli` copy, Install CLI copies `atomic-chat-core`. Supersedes the file-name part of the 2026-09-15 jan-cli record and the installer parts of the 2026-10-07 MLX and 2026-06-23 TurboQuant records.
- **2026-10-26** — [Ship deb, rpm and AUR packages from the AppImage build](2026-10-26-ship-deb-rpm-and-aur-packages-from-the-appimage-build.md) — nfpm packs Tauri's deb tree under `/opt/atomic-chat` with dependencies read from its ELF files; signed apt/dnf repository in its own bucket and `atomic-chat-bin` on the AUR follow a published release.
- **2026-10-22** — [Sign every Windows PE file through Tauri's signCommand and ship a Microsoft Store installer](2026-10-22-sign-every-windows-pe-via-tauri-signcommand-and-ship-an-msstore-installer.md) — x64 installers fully signed; `*_x64_msstore.exe` embeds the offline WebView2 installer; ARM64 and the publisher name stay as they were.
- **2026-10-21** — [Give the Linux window a stable app id](2026-10-21-give-the-linux-window-a-stable-app-id.md) — Wayland `app_id` / Hyprland class is `chat.atomic.app`, matched by the desktop entry's `StartupWMClass`.
- **2026-11-04** — [Close the Windows window to the tray only while a reply or download runs](2026-11-04-close-the-windows-window-to-the-tray-while-busy.md) — idle close still quits; ~400 ms exit grace for the analytics flush; `SetErrorMode` for the core and engines.
- **2026-10-21** — [Close the Linux window to the tray](2026-10-21-close-the-linux-window-to-the-tray.md) — under a bar with a tray, closing hides the window instead of stopping `:1337`; tray "Quit" exits; without a StatusNotifier host closing still quits.
- **2026-10-21** — [Let a package manager own updates](2026-10-21-let-a-package-manager-own-updates.md) — a marker file beside the AppImage or binary, or `ATOMIC_CHAT_PACKAGE_MANAGED=1`, turns the updater off, including its startup check and the updater service's plugin fallback.
- **2026-12-22** — [Open links with the host environment in the AppImage](2026-12-22-open-links-with-the-host-environment-in-the-appimage.md) — the opener plugin starts `xdg-open` with the bundle's libraries and reports success.
- **2026-10-19** — [Reveal files in the file manager from the blocking pool](2026-10-19-reveal-files-from-the-blocking-pool-on-linux.md) — the opener plugin's async reveal blocks on D-Bus inside tokio and aborts the Linux app.
- **2026-10-09** — [Hide the CLI in the app, and stop installing it on launch](2026-10-09-hide-the-cli-in-the-app.md)
- **2026-10-09** — [Gate releases beside the builds and warm their caches on main](2026-10-09-gate-releases-beside-the-builds-and-warm-caches-on-main.md) — installers reach the draft only after build and gate; caches are written on `main`, read by releases.
- **2026-10-02** — [Publish releases with make release-prod and feed the landing page from conf](2026-10-02-publish-releases-with-make-release-prod-and-feed-the-landing-from-conf.md)
- **2026-09-30** — [Stop a leftover app core before the Windows installer overwrites it](2026-09-30-stop-a-leftover-app-core-before-the-windows-installer-overwrites-it.md) — an update exits without `RunEvent::Exit`, so the core outlives the app.
- **2026-09-23** — [Add a Video page that shares the image runtime](2026-09-23-add-a-video-page-that-shares-the-image-runtime.md)
- **2026-09-23** — [Capture video posters in the webview](2026-09-23-capture-video-posters-in-the-webview.md)
- **2026-09-23** — [Catalog video families with a video block](2026-09-23-catalog-video-families-with-a-video-block.md)
- **2026-09-23** — [Keep bun-compiled binaries out of linuxdeploy's reach](2026-09-23-keep-bun-compiled-binaries-out-of-linuxdeploy.md) — bun payloads sit after the ELF sections; patchelf drops them.
- **2026-09-19** — [Keep document indexes in the data folder](2026-09-19-keep-document-indexes-in-the-data-folder.md)
- **2026-09-18** — [Keep the HTTP plugin's JS client on the Rust plugin's version](2026-09-18-keep-the-http-plugin-js-client-on-the-rust-plugin-version.md)
- **2026-09-04** — [Sanitize the AppImage environment before launching host processes](2026-09-04-sanitize-appimage-environment-before-launching-host-processes.md)
- **2026-08-19** — [Leave launch at startup off for new installs](2026-08-19-leave-launch-at-startup-off-for-new-installs.md)
- **2026-08-05** — [Default autostart on only for clean desktop installs](2026-08-05-default-autostart-on-only-for-clean-desktop-installs.md)
- **2026-08-05** — [Keep launch at startup opt-in and ignore development binaries](2026-08-05-keep-launch-at-startup-opt-in-and-ignore-development-binaries.md)
- **2026-08-03** — [Disable WebKit DMABUF rendering on Linux](2026-08-03-disable-webkit-dmabuf-rendering-on-linux.md)
- **2026-07-31** — [Keep Linux AppImage updates compatible with AppImageLauncher](2026-07-31-keep-linux-appimage-updates-compatible-with-appimagelauncher.md)
- **2026-07-13** — [Run tray status synchronization on Windows](2026-07-13-run-tray-status-synchronization-on-windows.md)
- **2026-06-16** — [Switch macOS autostart from `LaunchAgent` to `AppleScript` (real Login Item) + one-time choice-preserving migration for existing users](2026-06-16-switch-macos-autostart-from-launchagent-to-applescript-real.md)
- **2026-06-10** — [Default "Launch at startup" to ON for all users (new + existing), one-time seed, still user-disable-able](2026-06-10-default-launch-at-startup-to-on-for-all-users-new-existing-one.md)
- **2026-06-09** — [Add a cross-platform "Launch at startup" toggle via `tauri-plugin-autostart` (ATO-96)](2026-06-09-add-a-cross-platform-launch-at-startup-toggle-via-tauri-plugin.md)
- **2026-05-22** — [Windows ships `atomic-chat-cli.exe` as a copy of `jan.exe`](2026-05-22-windows-ships-atomic-chat-cli-exe-as-a-copy-of-jan-exe.md)
- **2026-05-22** — [Windows auto-updater uses NSIS as sole relauncher](2026-05-22-windows-auto-updater-uses-nsis-as-sole-relauncher.md)

## UI / UX (3)
- **2026-10-27** — [Run an agent from its Server card: Install, Configure, Connect](2026-10-27-run-an-agent-from-its-server-card.md) — Configure opens the agent; Connect starts the server and opens it again; cards ordered Claude Code, Codex, Atomic Agent, then OpenRouter usage.

- **2026-10-20** — [Set up the server from Overview with a guide that does the real work](2026-10-20-set-up-the-server-from-overview-with-a-guide.md)
- **2026-10-20** — [List Hub models in a table whose rows open in place](2026-10-20-list-hub-models-in-a-table-whose-rows-open-in-place.md) — supersedes the split view of the 2026-08-06 staff-picks record.
## UI / UX (2)
- **2026-10-20** — [Show hosted providers on Cloud and the user's own servers on Custom Endpoint](2026-10-20-show-hosted-providers-on-cloud-and-own-servers-on-custom-endpoint.md)
- **2026-10-20** — [List everything downloaded on a Downloads page](2026-10-20-list-everything-downloaded-on-a-downloads-page.md)
## UI / UX (146)

- **2026-12-24** — [Preserve motion across the Chat and Agent start routes](2026-12-24-start-composer-motion.md)
- **2026-12-24** — [Keep desktop window preferences in the main session](2026-12-24-desktop-window-preferences.md)
- **2026-12-24** — [Share a draft between Chat and Agent before the first send](2026-12-24-share-start-draft.md)
- **2026-12-21** — [Keep project browsing separate from agent access](2026-12-21-project-folder-browser.md)
- **2026-12-21** — [Keep chat reading tools scoped to their conversation](2026-12-21-chat-reading-tools.md)
- **2026-12-21** — [Derive chat results from the active conversation](2026-12-21-chat-results.md)
- **2026-12-21** — [Measure local model processes from the desktop session mirror](2026-12-21-sidebar-resources.md)
- **2026-12-21** — [Virtualize the Models Hub table and defer search indexing](2026-12-21-hub-catalog-rendering.md)
- **2026-12-21** — [Share settings forms across navigation sections](2026-12-21-settings-navigation.md)
- **2026-12-18** — [Use the llama.cpp sampler to turn off unconditional thinking](2026-12-18-llama-thinking-off.md)
- **2026-12-21** — [Preview a sidebar section without changing the route](2026-12-21-sidebar-hover-preview.md)
- **2026-12-18** — [Keep one active composer across split chats](2026-12-18-chat-tabs.md)
- **2026-12-18** — [Keep DFlash2 out of Hub model choices](2026-12-18-atomic-engine-rco.md)
- **2026-12-14** — [List unavailable engines separately in Models Hub](2026-12-14-list-unavailable-engines.md)
- **2026-12-11** — [Recommend hardware-specific models on first run](2026-12-11-recommend-hardware-models-on-first-run.md)
- **2026-12-10** — [Choose a model and engine on first run](2026-12-10-choose-model-and-engine-on-first-run.md)
- **2026-11-05** — [Link to an engine's settings on its unfolded row](2026-11-05-link-to-an-engines-settings-on-its-unfolded-row.md) — the picker's gear, Logs, Hub install and update links open Inference engines with the row unfolded; the engine's page keeps only its models; supersedes in part 2026-10-20.
- **2026-11-04** — [Name the model a send without a selection will start, and give composer actions full-size targets](2026-11-04-name-the-model-a-send-without-a-selection-will-start.md) — "Send with {{model}}" from the same pick as the auto-start; 36/40 px invisible targets on 28 px controls.
- **2026-10-29** — [Leave the first run's downloads to the download panel after setup](2026-10-29-leave-the-first-runs-downloads-to-the-download-panel-after-setup.md) — the handoff panel shows only an interrupted download, the model ready or the way back; supersedes in part 2026-10-22.
- **2026-10-28** — [Deliver the wait screen's model-ready email reminder](2026-10-28-deliver-model-ready-email-reminders.md) — supersedes hiding the form on 2026-10-27.
- **2026-10-28** — [Preserve a project’s first queued send across navigation](2026-10-28-preserve-project-first-send-across-navigation.md)
- **2026-10-27** — [Configure the server's engine from its picker, with the Hub's settings](2026-10-27-configure-the-servers-engine-from-its-picker.md) — a gear beside the engine opens the Hub's `EngineDetail` in a dialog; saved as changed, Done closes.
- **2026-10-27** — [Stack the corner notifications in one column and fold them after three seconds](2026-10-27-stack-the-corner-notifications-and-fold-them-after-three-seconds.md) — supersedes the `download` slot of 2026-09-14; reverses ATO-462's panel that stays expanded.
- **2026-10-27** — [Show the runtime in the macOS tray, and open the engine or model picker on click](2026-10-27-show-the-runtime-in-the-tray-and-open-its-picker-on-click.md)
- **2026-10-27** — [Drop the auto-approve note from the access menu](2026-10-27-drop-the-auto-approve-note-from-the-access-menu.md) — supersedes the menu note of 2026-10-21.
- **2026-10-27** — [Hide the wait screen's email reminder until it is delivered](2026-10-27-hide-the-email-reminder-until-it-is-delivered.md) — supersedes in part 2026-10-26.
- **2026-10-27** — [Make the default interface denser, and show every clickable thing as one](2026-10-27-make-the-default-interface-denser.md) — supersedes the heights of the 2026-10-20 control scale (28 / 24 / 32 px, 13 px Medium type).
- **2026-10-26** — [Keep unsent drafts across a relaunch](2026-10-26-keep-unsent-drafts-across-a-relaunch.md) — supersedes in part 2026-10-21.
- **2026-10-26** — [Show the update check result on its Settings row](2026-10-26-show-the-update-check-result-on-its-settings-row.md)
- **2026-10-26** — [Ask before removing a file from a project](2026-10-26-ask-before-removing-a-file-from-a-project.md)
- **2026-10-26** — [Let Stop end a voice start while the voice model is still loading](2026-10-26-let-stop-end-a-voice-start-while-the-voice-model-loads.md)
- **2026-10-26** — [Download the first-run chat model before image and video, even when chosen last](2026-10-26-download-the-chat-model-before-image-and-video.md)
- **2026-10-26** — [Offer Back to setup after every chat handoff, in the session that handed off](2026-10-26-offer-back-to-setup-after-every-chat-handoff.md)
- **2026-10-26** — [Show a wait screen while the first model downloads](2026-10-26-show-a-wait-screen-while-the-first-model-downloads.md) — supersedes in part 2026-10-22.
- **2026-10-26** — [Show notifications as allowed only once the user allows them in setup](2026-10-26-show-notifications-allowed-only-once-allowed-in-setup.md)
- **2026-10-23** — [Draw the download panel as the first-run strip](2026-10-23-draw-the-download-panel-as-the-first-run-strip.md)
- **2026-10-23** — [Notify every completion unless it is on screen](2026-10-23-notify-every-completion-unless-it-is-on-screen.md) — supersedes in part 2026-09-29.
- **2026-10-23** — [Offer three models, then Hugging Face, on the first-run model step](2026-10-23-offer-three-models-then-hugging-face-on-the-first-run-model-step.md) — supersedes in part 2026-09-11.
- **2026-10-23** — [Run the first-run flow in three variants: full, model only, none](2026-10-23-run-the-first-run-flow-in-three-variants.md)
- **2026-10-22** — [Replace the Welcome screen with a full-screen first-run flow](2026-10-22-replace-the-welcome-screen-with-a-full-screen-first-run-flow.md) — supersedes in part 2026-08-12, 2026-09-16, 2026-08-19 and 2026-09-11.
- **2026-10-22** — [Fold the sidebar over the page when the window is narrow, and bound its width](2026-10-22-fold-the-sidebar-over-the-page-when-the-window-is-narrow.md)
- **2026-10-22** — [Show full names in the sidebar, and tell colliding rows apart by their last activity](2026-10-22-show-full-names-and-tell-colliding-sidebar-rows-apart.md)
- **2026-10-22** — [Name the served model readably on the Server card](2026-10-22-name-the-served-model-readably-on-the-server-card.md)
- **2026-10-22** — [Stack Activity's request details under the list when the page is narrow](2026-10-22-stack-activity-request-details-under-the-list-when-narrow.md)
- **2026-10-22** — [Give a connector's name the title row and its badges the line below](2026-10-22-give-a-connector-name-the-title-row-and-badges-the-line-below.md)
- **2026-10-22** — [Show an assistant's initial when it has no avatar](2026-10-22-show-an-assistants-initial-when-it-has-no-avatar.md)
- **2026-10-22** — [Stack the Skills list and instructions when the page is narrow](2026-10-22-stack-the-skills-list-and-instructions-when-the-page-is-narrow.md)
- **2026-10-22** — [Show the Cloud catalog and a provider's configuration in turn on a narrow page](2026-10-22-show-the-cloud-catalog-and-configuration-in-turn-on-a-narrow-page.md)
- **2026-10-22** — [Give model picker rows a second line for quant, owner and source](2026-10-22-give-model-picker-rows-a-second-line-for-quant-owner-and-source.md)
- **2026-10-21** — [Check a cloud key before calling it connected](2026-10-21-check-a-cloud-key-before-calling-it-connected.md) — supersedes the "no key error state" clause of the 2026-10-20 Cloud record.
- **2026-10-21** — [Say on the card why an MCP server did not start](2026-10-21-say-on-the-card-why-an-mcp-server-did-not-start.md)
- **2026-10-21** — [Keep thread windows in step through the thread files](2026-10-21-keep-thread-windows-in-step-through-the-thread-files.md)
- **2026-10-21** — [Store why a chat turn failed on its message](2026-10-21-store-why-a-chat-turn-failed-on-its-message.md)
- **2026-10-21** — [Keep each composer's unsent draft with its own chat](2026-10-21-keep-each-composers-draft-with-its-own-chat.md)
- **2026-10-21** — [Say in the access menu when auto-approve overrides Restricted](2026-10-21-say-in-the-access-menu-when-auto-approve-overrides-restricted.md)
- **2026-10-20** — [Name every Hub row's parameters and hold the place of what loads](2026-10-20-name-every-hub-rows-parameters-and-hold-the-place-of-what-loads.md)
- **2026-10-20** — [Unfold engine settings and offer engine updates on the overview](2026-10-20-unfold-engine-settings-and-offer-engine-updates-on-the-overview.md) — supersedes the status, card link and switch of the grouped overview.
- **2026-10-20** — [List the inference engines on one grouped overview](2026-10-20-list-inference-engines-on-one-grouped-overview.md)
- **2026-10-20** — [Split the API screen into Overview, Activity, Connections and Engine & model](2026-10-20-split-the-api-screen-into-overview-activity-connections-and-model.md)
- **2026-10-20** — [Give the server's configuration and remote access their own pages](2026-10-20-give-server-configuration-and-remote-access-their-own-pages.md)
- **2026-10-20** — [Put every control on a 36 / 24 / 40 px scale](2026-10-20-put-every-control-on-a-36-24-40-px-scale.md)
- **2026-10-20** — [Attach with one paperclip and gather what the model may do in the access menu](2026-10-20-attach-with-one-paperclip-and-gather-access-in-one-menu.md)
- **2026-10-19** — [Navigate with an icon rail and a contextual sidebar](2026-10-19-navigate-with-an-icon-rail-and-a-contextual-sidebar.md)
- **2026-10-09** — [Match file_ids by name, and tell the model documents are attached](2026-10-09-match-file-ids-by-name-and-tell-the-model-documents-are-attached.md)
- **2026-10-09** — [A send waits for web search that is still connecting](2026-10-09-a-send-waits-for-web-search-that-is-still-connecting.md)
- **2026-10-08** — [Cite documents by name, and retrieve one query per fact (ATO-551, ATO-552)](2026-10-08-cite-documents-by-name-and-retrieve-one-query-per-fact.md)
- **2026-10-08** — [A thread's Chat calls back into the page mounted now](2026-10-08-a-threads-chat-calls-back-into-the-page-mounted-now.md)
- **2026-10-05** — [Keep desktop internal links in the app router](2026-10-05-keep-desktop-internal-links-in-the-app-router.md)
- **2026-09-29** — [Notify the desktop when a download or a generation finishes](2026-09-29-notify-the-desktop-when-a-download-or-generation-finishes.md)
- **2026-09-25** — [Clear the composer selection after a failed model load](2026-09-25-clear-the-composer-selection-after-a-failed-load.md)
- **2026-09-22** — [Keep the composer's approval label plain](2026-09-22-keep-the-composers-approval-label-plain.md)
- **2026-09-19** — [Say when MCP tools are auto-approved](2026-09-19-say-when-mcp-tools-are-auto-approved.md)
- **2026-09-18** — [Keep a reply the user stopped](2026-09-18-keep-a-reply-the-user-stopped.md)
- **2026-09-18** — [Release chat after context growth stops](2026-09-18-release-chat-after-context-growth-stops.md)

- **2026-09-18** — [Preserve gallery selection during image generation](2026-09-18-image-viewer-live-selection.md)
- **2026-09-17** — [Describe collapsed tool calls with localized human actions](2026-09-17-tool-call-friendly-copy.md)
- **2026-09-17** — [Dock inline approvals to the composer border](2026-09-17-agent-approval-composer-stack.md)
- **2026-09-17** — [Show connector actions according to configuration state](2026-09-17-connector-card-state-actions.md)
- **2026-09-17** — [Widen the model selector and distinguish supported download formats](2026-09-17-model-selector-format-width.md)
- **2026-09-17** — [Wrap chat code within a consistent padded surface](2026-09-17-chat-code-block-wrap.md)
- **2026-09-17** — [Keep live reasoning bounded through completion](2026-09-17-reasoning-stream-layout-stability.md)
- **2026-09-17** — [Keep onboarding download actions compact and stable](2026-09-17-onboarding-row-polish.md)
- **2026-09-17** — [Clear the composer selection after an explicit local model unload](2026-09-17-unload-clears-model-selection.md)
- **2026-09-17** — [Keep connector logos in rounded-square tiles](2026-09-17-connector-icon-rounded-square.md)
- **2026-09-17** — [Keep model-loading snackbar copy stable across stages](2026-09-17-model-load-stable-copy.md)
- **2026-09-17** — [Show web search availability from discovered tools](2026-09-17-web-search-reliability.md)
- **2026-09-17** — [Keep model selection empty after skipping onboarding](2026-09-17-onboarding-skip-no-autostart.md)
- **2026-09-17** — [Keep the model-ready snackbar compact](2026-09-17-compact-model-loaded-snackbar.md)
- **2026-09-17** — [Give the composer model settings a bounded reading width](2026-09-17-model-settings-popover-reading-width.md)
- **2026-09-17** — [Give the approval menu room for a complete Full access sentence](2026-09-17-approval-menu-copy-width.md)
- **2026-09-17** — [Give every connector card one anatomy: the action at the top-right, a status + toggle footer on every card](2026-09-17-one-anatomy-for-every-connector-card.md)
- **2026-09-17** — [Keep the download panel's readout on one fixed line](2026-09-17-keep-the-download-panel-readout-on-one-line.md)
- **2026-09-17** — [Warn before a download that won't fit in memory; red rows only](2026-09-17-warn-before-a-download-that-wont-fit-in-memory.md)
- **2026-09-17** — [Lay the onboarding rows out as one column: a fit badge with a word, the size inside the button, one button width](2026-09-17-one-button-column-and-a-fit-badge-on-the-onboarding-rows.md)
- **2026-09-17** — [Seed one web search on a fresh install, and lay connector rows out like model rows](2026-09-17-seed-one-web-search-and-lay-out-connector-rows-like-model-rows.md)
- **2026-09-17** — [Text fonts lead the font stacks; the emoji face is carved out of them with `unicode-range`](2026-09-17-text-fonts-lead-the-stack-the-emoji-face-is-carved-out-by-unicode-range.md)
- **2026-09-17** — [Show onboarding's full recommended list in the reply gate, marks and sizes included, and seat the folder route among the routes](2026-09-17-reply-gate-shows-the-full-recommended-list.md)
- **2026-09-16** — [Confirm Full access before enabling it, every time](2026-09-16-confirm-full-access-before-enabling-it.md)
- **2026-09-16** — [Unfold the release notes inside the update banner](2026-09-16-unfold-release-notes-inside-the-update-banner.md)
- **2026-09-16** — [Name connectors in the plugins menu by what they do, not by how many tools they have](2026-09-16-name-connectors-by-what-they-do.md)
- **2026-09-16** — [The effort setting applies only to new messages; a stored message renders the parts it has](2026-09-16-effort-setting-applies-only-to-new-messages.md)
- **2026-09-16** — [Let the composer's model list download: recommendations when empty, Hugging Face under the search](2026-09-16-model-selector-download-picks.md)
- **2026-09-16** — [Show the running download first in the reply gate, arm the message on it, and share the panel's Cancel](2026-09-16-show-the-running-download-first-in-the-reply-gate.md)
- **2026-09-16** — [Stay on the Welcome screen until the download lands](2026-09-16-stay-on-the-welcome-screen-until-the-download-lands.md)
- **2026-09-16** — [Mark each recommended row with its fit, and list the picks by it](2026-09-16-mark-each-recommended-row-with-its-fit.md)
- **2026-09-16** — [Offer the manifest's recommendation on the reminder card too, and stop waiting for it after 8 s](2026-09-16-offer-the-manifest-recommendation-on-the-reminder-card-too.md)
- **2026-09-15** — [Ask for a model with the same rows and the same list as onboarding, and open the Hub from both](2026-09-15-ask-for-a-model-with-the-same-rows-and-list-as-onboarding.md)
- **2026-09-15** — [Say what a project file upload is waiting on, and never hide a failed listing](2026-09-15-say-what-a-project-upload-is-waiting-on.md)
- **2026-09-15** — [Say what a model load is waiting on, and let it be cancelled](2026-09-15-say-what-a-model-load-is-waiting-on-and-let-it-be-cancelled.md)
- **2026-09-15** — [Show every tool call as its own line in the message](2026-09-15-show-every-tool-call-as-its-own-line.md)
- **2026-09-15** — [Mark Full access by its icon and words, not by colour](2026-09-15-mark-full-access-by-icon-and-words-not-colour.md)
- **2026-09-14** — [One update banner in the bottom-right corner at a time](2026-09-14-one-update-banner-in-the-corner-at-a-time.md)
- **2026-09-11** — [List the Hub picks under the onboarding offer](2026-09-11-list-the-hub-picks-under-the-onboarding-offer.md)
- **2026-09-11** — [Pick the model and its reasoning effort from one composer pill](2026-09-11-pick-the-model-and-its-effort-from-one-composer-pill.md)
- **2026-09-11** — [Show engine state in the model dot and let a Stop hold](2026-09-11-show-engine-state-in-the-model-dot-and-let-a-stop-hold.md)
- **2026-09-09** — [Resolve the reply model on send instead of asking (ATO-461)](2026-09-09-resolve-the-reply-model-on-send-instead-of-asking.md)
- **2026-09-07** — [Answer a blocked send with a widget, not a red line (ATO-453)](2026-09-07-answer-a-blocked-send-with-a-widget-not-a-red-line.md)
- **2026-09-04** — [Do not estimate ChatGPT subscription token speed](2026-09-04-do-not-estimate-chatgpt-subscription-token-speed.md)
- **2026-09-04** — [Bound streaming reasoning render cost](2026-09-04-bound-streaming-reasoning-render-cost.md)
- **2026-09-02** — [Switch single MCP tools per connector from a tools dialog; a connector's per-chat on/off lives there too](2026-09-02-switch-single-mcp-tools-per-connector-from-a-tools-dialog.md)
- **2026-09-02** — [Measure and surface MCP tool cost in chat; never trim or hide schemas](2026-09-02-measure-and-surface-mcp-tool-cost-in-chat.md)
- **2026-08-27** — [Connect a ChatGPT subscription as a model provider](2026-08-27-connect-a-chatgpt-subscription-as-a-model-provider.md)
- **2026-08-27** — [Move cloud providers out of Settings into a Cloud page](2026-08-27-move-cloud-providers-into-a-cloud-page.md)
- **2026-08-24** — [GAIA L1: media tools, PDF-from-URL, and web recovery fallbacks](2026-08-24-gaia-l1-media-tools-and-web-recovery.md)
- **2026-08-24** — [GAIA L1: answer contract, reformulator, and harness sampling](2026-08-24-gaia-l1-answer-contract-and-harness.md)
- **2026-08-24** — [Spill oversized observations to the workspace instead of compressing them](2026-08-24-spill-oversized-observations-instead-of-compressing-them.md)
- **2026-08-24** — [Dictate into the composer with a local Voxtral model on `llamacpp-upstream`](2026-08-24-dictate-into-the-composer-with-a-local-voxtral-model.md)
- **2026-08-21** — [Never list TurboQuant next to upstream llama.cpp](2026-08-21-never-list-turboquant-next-to-upstream-llama-cpp.md)
- **2026-08-21** — [Keep attachments when a message is edited in a chat thread](2026-08-21-keep-attachments-when-a-message-is-edited-in-a-chat-thread.md)
- **2026-08-21** — [Edit messages inline in the transcript instead of in a modal dialog](2026-08-21-edit-messages-inline-in-the-transcript-instead-of-a-modal.md)
- **2026-08-19** — [Let onboarding connect a cloud provider](2026-08-19-let-onboarding-connect-a-cloud-provider.md)
- **2026-08-14** — [Offer a thinking level only where the chat template declares one](2026-08-14-offer-a-thinking-level-only-where-the-chat-template-declares-one.md)
- **2026-08-14** — [Show the streaming code while an HTML artifact generates](2026-08-14-show-the-streaming-code-while-an-html-artifact-generates.md)
- **2026-08-14** — [Collapse the engine log behind a toggle in the model-load toast](2026-08-14-collapse-the-engine-log-behind-a-toggle-in-the-model-load-toast.md)
- **2026-08-13** — [Move sampling back onto each assistant (per-assistant sampler, popover stays the only editor)](2026-08-13-move-sampling-back-onto-each-assistant.md)
- **2026-08-13** — [Revert the Settings and Model Providers UI rework; keep runtime engine updates](2026-08-13-revert-the-settings-and-model-providers-ui-rework-keep-runtime.md)
- **2026-08-12** — [Split Model Providers into Local/Cloud tabs and hide engine settings](2026-08-12-split-model-providers-into-local-and-cloud-tabs-and-hide-engine-settings.md)
- **2026-08-12** — [Auto-start a model found on disk instead of showing the onboarding picker](2026-08-12-auto-start-a-model-found-on-disk-instead-of-showing-the-picker.md)
- **2026-08-12** — [Render reasoning as its own block outside the activity block](2026-08-12-render-reasoning-as-its-own-block-outside-the-activity-block.md)
- **2026-08-11** — [Own the settings chrome in a layout route and highlight the clicked provider optimistically](2026-08-11-own-the-settings-chrome-in-a-layout-route.md)
- **2026-08-11** — [Split local and cloud providers in Settings; `active` means the cloud provider was added](2026-08-11-split-local-and-cloud-providers-in-settings.md)
- **2026-08-07** — [Keep sidebar and model-picker interactions off the I/O path](2026-08-07-keep-sidebar-and-model-picker-interactions-off-the-io-path.md)
- **2026-07-31** — [Disable the transparent Windows window to stop the softbuffer fatal panic](2026-07-31-disable-transparent-windows-window-to-stop-softbuffer-panic.md)
- **2026-07-30** — [Reveal the Windows window after native setup](2026-07-30-reveal-windows-after-first-frontend-frame.md)
- **2026-11-19** — [Edit engine context length from chat](2026-11-19-edit-engine-context-in-chat.md)
- **2026-07-27** — [Replace advanced model settings with a focused context control](2026-07-27-replace-advanced-model-settings-with-a-focused-context-control.md)
- **2026-07-23** — [Present the Agent working directory as the Files root](2026-07-23-present-the-agent-working-directory-as-the-files-root.md)
- **2026-07-21** — [Separate Chat and Agent navigation in the sidebar](2026-07-21-separate-chat-and-agent-navigation-in-the-sidebar.md)
- **2026-06-15** — [Pin the filesystem MCP server version (cache-bust the stale `bun` copy) + add a `cwd` field for spawned stdio servers (ATO-164)](2026-06-15-pin-the-filesystem-mcp-server-version-cache-bust-the-stale-bun.md)
- **2026-06-12** — [Make sampling global (model-bar popover) + slim the assistant to persona-only (ATO-155 rework)](2026-06-12-make-sampling-global-model-bar-popover-slim-the-assistant-to.md)
- **2026-06-11** — [Add a unified "Sampling — {assistant}" popover (assistant switcher + sampling params in one place) (ATO-155)](2026-06-11-add-a-unified-sampling-assistant-popover-assistant-switcher.md)
- **2026-06-10** — [Render inline image (`file`) parts in the chat thread bubble (ATO-120)](2026-06-10-render-inline-image-file-parts-in-the-chat-thread-bubble-ato-120.md)

## Inference core extraction — atomic-chat-core (29)

- **2026-12-02** — [Report an unusable core directory before spawning](2026-12-02-report-an-unusable-core-directory.md)
- **2026-12-02** — [Rate-limit repeated cold starts of the app core](2026-12-02-rate-limit-repeated-core-cold-starts.md)
- **2026-11-26** — [Bind LoRA adapters to local model installations](2026-11-26-model-lora-selection.md)

- **2026-10-26** — [Keep a slow core that is still alive attached](2026-10-26-keep-a-slow-core-that-is-still-alive-attached.md)
- **2026-09-28** — [The Logs window merges the app's and the core's logs from disk](2026-09-28-the-logs-window-merges-app-and-core-logs-from-disk.md)
- **2026-09-27** — [The core is the only source of hardware facts and backend decisions](2026-09-27-the-core-is-the-only-source-of-hardware-facts-and-backend-decisions.md)
- **2026-09-22** — [Desktop e2e brings its own image engine, tunnel and catalog, and expects what the app unpacks by itself](2026-09-22-desktop-e2e-brings-its-own-image-engine-tunnel-and-catalog.md)
- **2026-09-21** — [A factory reset removes the core's folder and keeps every provider's backends](2026-09-21-a-factory-reset-removes-the-cores-folder-and-keeps-every-providers-backends.md)
- **2026-09-19** — [Ask the core before concluding a session does not exist](2026-09-19-ask-the-core-before-concluding-a-session-does-not-exist.md)
- **2026-09-19** — [End a local stream on the channel, not on the command's return](2026-09-19-end-a-local-stream-on-the-channel-not-on-the-commands-return.md)
- **2026-09-19** — [Restart through the exit handler](2026-09-19-restart-through-the-exit-handler.md)
- **2026-09-18** — [Stop the core before moving the data folder](2026-09-18-stop-the-core-before-moving-the-data-folder.md)
- **2026-09-17** — [Keep app mirrors coherent and import the pre-core optimum](2026-09-17-preserve-stage6-mirrors-and-optimal-cache.md)
- **2026-09-17** — [The core owns every desktop runtime unconditionally](2026-09-17-the-core-owns-every-desktop-runtime-unconditionally.md)
- **2026-09-17** — [Lease runtime loads across owner handover](2026-09-17-lease-runtime-loads-across-handover.md)
- **2026-09-17** — [Reconcile app-core server ownership before reporting success](2026-09-17-reconcile-core-server-ownership.md)
- **2026-09-17** — [Isolate application and CLI core owners](2026-09-17-isolate-app-and-cli-cores.md)
- **2026-09-16** — [Bridge core-owned backend work into existing app events](2026-09-16-bridge-core-owned-backend-progress-and-cache.md)
- **2026-09-16** — [Change the inference runtime owner only while it is idle](2026-09-16-change-runtime-owner-only-while-idle.md)
- **2026-09-16** — [Retry only read-only core calls and resume events after the snapshot cursor](2026-09-16-retry-only-read-only-core-calls-and-resume-after-snapshot.md)
- **2026-09-16** — [The webview reaches the core only through Rust](2026-09-16-the-webview-reaches-the-core-only-through-rust.md)
- **2026-09-16** — [Keep handles to the cores we start, purely to reap them](2026-09-16-reap-the-cores-we-start-even-though-we-detach-them.md)
- **2026-09-16** — [Claim models before mutating runtime state](2026-09-16-claim-models-before-mutating-runtime-state.md)
- **2026-09-15** — [Extract the inference core into atomic-chat-core](2026-09-15-extract-the-inference-core-into-atomic-chat-core.md)
- **2026-09-15** — [Migrate to the core in phases](2026-09-15-migrate-to-the-core-in-phases.md)
- **2026-09-15** — [Pin wire contracts with Rust fixtures](2026-09-15-pin-wire-contracts-with-rust-fixtures.md)
- **2026-09-15** — [The core ships as a bundled resource and runs as an independent owner](2026-09-15-the-core-is-a-bundled-resource-and-an-independent-owner.md)
- **2026-09-15** — [jan-cli keeps its file name and becomes a copy of the core](2026-09-15-jan-cli-keeps-its-name-and-becomes-the-core.md)
- **2026-09-15** — [Sign the core with JIT entitlements and verify the universal artifact](2026-09-15-sign-the-core-with-jit-entitlements.md)
- **2026-09-15** — [Pin the core version in the app and reject protocol mismatches](2026-09-15-pin-the-core-version-and-reject-mismatches.md)

## Splash (17)

- **2026-12-10** — [Remove Splash bindings with their source model](2026-12-10-remove-splash-bindings-with-their-source-model.md)
- **2026-12-10** — [Keep compatible installation choices visible under a Hub filter](2026-12-10-keep-compatible-installation-choices-visible-under-a-hub-filter.md)
- **2026-12-10** — [Show Splash package choices and readable model names](2026-12-10-show-splash-package-choices-and-readable-model-names.md)
- **2026-12-10** — [Follow the native Splash job for validation status](2026-12-10-follow-the-native-splash-job-for-validation-status.md)
- **2026-12-10** — [Use the running Splash session for Agent](2026-12-10-use-the-running-splash-session-for-agent.md)
- **2026-12-10** — [Choose the engine before installing a Splash-capable model](2026-12-10-choose-the-engine-before-installing-a-splash-capable-model.md)
- **2026-12-10** — [Replay Splash preparation and recover local paths](2026-12-10-replay-splash-preparation-and-recover-local-paths.md)
- **2026-12-10** — [Verify unlisted Splash checkpoints by object identity](2026-12-10-verify-unlisted-splash-checkpoints-by-object.md)
- **2026-12-10** — [Pin third-party Splash GGUF before transfer](2026-12-10-pin-third-party-splash-gguf-before-transfer.md)
- **2026-12-10** — [Replay all Splash registry records from one decision](2026-12-10-replay-all-splash-registry-records.md)
- **2026-12-10** — [Reclaim Splash drafts only after all holds end](2026-12-10-reclaim-splash-drafts-only-after-all-holds-end.md)
- **2026-12-10** — [Switch compatible Splash bindings together](2026-12-10-switch-compatible-splash-bindings-together.md)
- **2026-12-10** — [Keep the old Splash generation available until confirmation](2026-12-10-keep-the-old-splash-generation-until-confirmation.md)
- **2026-12-09** — [Share Splash draft transfers by pinned content](2026-12-09-share-splash-draft-transfers-by-content.md)
- **2026-12-09** — [Hold a core lease for legacy writes to Splash sources](2026-12-09-lease-legacy-splash-source-writes.md)
- **2026-12-09** — [Publish the first Splash model after core decides](2026-12-09-publish-splash-after-core-decides.md)
- **2026-12-09** — [Filter Splash across model formats](2026-12-09-filter-splash-across-model-formats.md)

## Strata (3)

- **2026-11-16** — [Group Strata quantizations in the Hub](2026-11-16-group-strata-quantizations-in-the-hub.md)
- **2026-11-16** — [Curate Strata in the Mac Model Hub](2026-11-16-curate-strata-in-the-mac-model-hub.md)
- **2026-11-16** — [Keep Strata source acquisition in desktop](2026-11-16-keep-strata-source-acquisition-in-desktop.md)

## Managed engines (2)

- **2026-10-06** — [Ship vLLM as the second managed engine](2026-10-06-ship-vllm-as-the-second-managed-engine.md)
- **2026-10-06** — [Drive managed engines from one registry and one model store](2026-10-06-drive-managed-engines-from-one-registry-and-one-model-store.md)

## TensorRT-LLM on Windows (1)

- **2026-10-01** — [Ship TensorRT-LLM on Linux and Windows and let the core hide it](2026-10-01-ship-tensorrt-llm-on-linux-and-windows-and-let-the-core-hide-it.md) (supersedes the Linux-only extension record below)

## TensorRT-LLM on Linux (3)

- **2026-09-30** — [Run the privileged host step through pkexec on a copy of the core](2026-09-30-run-the-privileged-host-step-through-pkexec-on-a-copy-of-the-core.md)
- **2026-09-30** — [TensorRT-LLM is a Linux-only extension that decides its own visibility](2026-09-30-tensorrt-llm-is-a-linux-only-extension-that-decides-its-own-visibility.md)
- **2026-09-30** — [Run Agent turns on TensorRT-LLM through its session gateway](2026-09-30-run-agent-turns-on-tensorrt-llm-through-its-session-gateway.md)

## Other (26)

- **2026-11-24** — [Turn the account on in release builds](2026-11-24-turn-the-account-on-in-release-builds.md) — `PlatformFeature.ACCOUNTS` on for every desktop build; strings en/fr/ru only, the onboarding step still promises chat sync; supersedes the release-gate clauses of 2026-11-10 and 2026-11-11.
- **2026-11-23** — [Announce an access request wherever the person is](2026-11-23-announce-an-access-request-wherever-the-person-is.md) — OS notification per request while the window is away (Settings switch), corner card with "Review" on other pages, nothing on Remote models; dedupe by grant id; no desktop click handler, so the card waits for the window's return; supersedes the request toast of 2026-11-12.
- **2026-11-12** — [Share and use models through the Atomic Chat account](2026-11-12-share-and-use-models-through-the-account.md) — host + client of the backend's remote access API in Rust (`account/remote/`, HPKE keys per device, sealed addresses, `atomic-remote.json`); core `PUT /server/client-keys`; sharing needs the server key; "<computer> (remote)" managed providers; Account sidebar is back (Overview, Remote models).
- **2026-11-11** — [Give the account its own section and an onboarding step](2026-11-11-give-the-account-its-own-section-and-an-onboarding-step.md) — avatar opens `/account/` (no sidebar yet); optional `account` step between media and purpose (full variant, accounts flag); shared `useAccountSignIn`; cached Devices list.
- **2026-11-10** — [Sign in to an Atomic Chat account from the desktop app](2026-11-10-sign-in-to-an-atomic-chat-account.md) — Rust owns the session (0600 file, single-flight refresh, no tokens over IPC); Google via loopback; rail avatar → Settings → Account; dev-only flag.
- **2026-11-04** — [Keep an isolated profile's webview storage in the profile](2026-11-04-keep-an-isolated-profiles-webview-storage-in-the-profile.md) — `ATOMIC_CHAT_PROFILE_DIR` windows get their own WebKit store (random id kept in the profile) and WebView2/WebKitGTK directory; single-instance lock unchanged.
- **2026-10-28** — [Bound support writes and preserve retry identity](2026-10-28-bound-support-writes-and-preserve-retry-identity.md)

- **2026-10-26** — [Chat with the team through a support relay, with diagnostics attached](2026-10-26-chat-with-the-team-through-a-support-relay.md)
- **2026-09-30** — [Hide the Apple on-device provider](2026-09-30-hide-the-apple-on-device-provider.md)
- **2026-09-22** — [Keep an unseen e2e window rendering](2026-09-22-keep-an-unseen-e2e-window-rendering.md)
- **2026-09-21** — [Run desktop e2e scenarios side by side](2026-09-21-run-desktop-e2e-scenarios-side-by-side.md)
- **2026-09-18** — [Drive the desktop UI through an embedded WebDriver on an isolated profile](2026-09-18-drive-the-desktop-ui-through-an-embedded-webdriver-on-an-isolated-profile.md)
- **2026-09-17** — [Re-point the web-app test storage globals at jsdom on Node ≥ 25](2026-09-17-repoint-web-app-test-storage-globals-at-jsdom-on-node-25.md)
- **2026-09-17** — [Use a short default assistant prompt and migrate only exact defaults](2026-09-17-default-system-prompt-short.md)
- **2026-09-16** — [Migrate Jan-branded assistant prompts to the Atomic Chat default by signature, not by version](2026-09-16-migrate-jan-branded-assistant-prompts.md)
- **2026-09-16** — [Automate acceptance with layered Tauri evidence](2026-09-16-automate-acceptance-with-layered-tauri-evidence.md)
- **2026-09-14** — [Re-pin filesystem MCP specs the app wrote itself](2026-09-14-re-pin-filesystem-mcp-specs-the-app-wrote-itself.md)
- **2026-08-21** — [Strip every non-image file part before the model converter](2026-08-21-strip-every-non-image-file-part-before-the-model-converter.md)
- **2026-07-31** — [Surface MCP server runtime errors (ATO-385)](2026-07-31-surface-mcp-server-runtime-errors.md)
- **2026-07-31** — [Fallback between HTTP-based MCP transports (ATO-384, ATO-385)](2026-07-31-fallback-between-http-based-mcp-transports.md)
- **2026-07-29** — [Gate agent changes with local contract evidence](2026-07-29-gate-agent-changes-with-local-contract-evidence.md)
- **2026-07-28** — [Grade tests by critical-flow evidence](2026-07-28-grade-tests-by-critical-flow-evidence.md)
- **2026-07-28** — [Pin backend artifacts to verified tags](2026-07-28-pin-backend-artifacts-to-verified-tags.md)
- **2026-07-28** — [Test frontend Tauri adapters through official mocks](2026-07-28-test-frontend-tauri-through-official-mocks.md)
- **2026-07-28** — [Isolate the unstable Tauri IPC test API](2026-07-28-isolate-tauri-ipc-test-api.md)
- **2026-07-23** — [Isolate the Windows Common Controls test manifest by feature](2026-07-23-isolate-the-windows-common-controls-test-manifest-by-feature.md)
- **2026-07-20** — [Open Agent-referenced files from assistant summaries](2026-07-20-open-agent-referenced-files-from-assistant-summaries.md)
- **2026-10-30** — [Pin diffusion downloads to each repository's commit](2026-10-30-pin-diffusion-catalog-downloads.md) — optional transformer and side-file revision pins, independent URL construction, and corrected Z-Image Turbo metadata.
- **2026-11-01** — [Use one model catalog and persist immutable download plans](2026-11-01-unify-model-catalog-and-download-plans.md).

- **2026-11-02** — [Preserve generated Hub discovery alongside managed model pins](2026-11-02-preserve-hub-discovery-and-model-pins.md)
- **2026-11-19** — [Group configured Strata models by weights repository](2026-11-19-reuse-strata-profiles-from-the-model-catalog.md)
- **2026-11-23** — [Compact chat history instead of growing the window](2026-11-23-compact-chat-history-instead-of-growing-the-window.md)
- **2026-11-24** — [Let the core size the default window](2026-11-24-let-the-core-size-the-default-window.md) (supersedes 2026-06-15 MLX 16K default)
- **2026-12-11** — [Recover PDF extractor panics in release builds](2026-12-11-recover-pdf-extractor-panics.md)
- **2026-12-16** — [Let users open Atomic Chat during engine installation](2026-12-16-background-engine-setup.md)
- **2026-12-16** — [Offer pinned NVIDIA recipes on RTX Spark](2026-12-16-rtx-spark.md)
- **2026-12-17** — [Use installed capacity for RTX Spark onboarding](2026-12-17-rtx-spark-memory.md)
- **2026-12-24** — [Keep Simple setup copy in the managed model catalog](2026-12-24-onboarding-card-copy.md)
