---
date: 2026-12-29
title: "Use the installed atomic-engine verdict for Muse Glimmer tools"
---

# 2026-12-29 — Use the installed atomic-engine verdict for Muse Glimmer tools

**Context** Muse Glimmer 1.5 can call functions on compatible r16 builds.
Older adapter 5 builds use the same weight IDs with tools disabled. This
supersedes the Muse restriction in the [weight selection](2026-12-29-atomic-engine-nano-muse.md)
and [Nano tools](2026-12-29-atomic-engine-nano-tools.md) decisions.

**Decision** Before installation the Hub reads the v5 variant's explicit
`tools` flag. For installed weights, Core's atomic-engine listing takes
precedence, including for the older `1_5` spelling. The Hub drops the Muse
summary when its tool claim conflicts with that listing. Chat and Agent
require `capabilities.tools === true` for the selected quant. The extension
looks up tools, context and reasoning by the same installed ID.

Chat sends OpenAI function definitions with JSON Schema in `function.parameters`.
When tools are available the choice defaults to `auto` and an explicit `none`
is preserved. Saved sampling settings cannot inject tools or force a call.
Agent uses Pi's OpenAI completions profile. Neither path requests strict
schemas or forced calls. Muse keeps greedy defaults without reasoning
controls. Nano retains low, high and max.

**Consequences** The manifest's 32,768 tokens are an upper bound. Core can
select 4,096 tokens on a smaller device. Agent checks the running model and
provider in `/v1/models` and requires at least 32,768 tokens. A short or
unknown window leaves the draft intact. Chat can still use tools within a
smaller window when Core permits them and the prompt and schemas fit.

**Owner** team

[Extension](../../extensions/atomic-engine-extension/src/index.ts) ·
[Hub](../../web-app/src/lib/hub-installed.ts) ·
[Chat](../../web-app/src/lib/custom-chat-transport.ts) ·
[Agent](../../web-app/src/stores/pi-agent-store.ts)
