---
date: 2026-12-15
title: "Scope Maya settings to DeepSeek loads"
---

# Scope Maya settings to DeepSeek loads

Atomic Engine runs both strata-poly and maya-ds4. Core 0.26.0 validates provider settings before it selects a worker. A partial edit to a Maya number could therefore prevent a Qwen4 load. DSpark and vision are also per-load options.

Keep the existing context, timeout and MTP synchronization. Store Maya preferences under the extension's `maya_` prefix and apply only non-default values as load overrides when Core reports `runtime: maya-ds4` for the requested ID. Explicit caller overrides take precedence. CLI defaults remain independent. DSpark requires a matching file and an opt-in. The projector is automatic unless the user disables vision. Lossy options start blank.

Show the controls from the first CUDA 13 release with Maya. A customized launch costs one additional model check. Core validates override values at load time. The app does not download optional companions from the settings page.

Owner: team

See [Atomic Engine](2026-12-04-add-atomic-engine.md) and [the extension](../../extensions/atomic-engine-extension/src/index.ts).
