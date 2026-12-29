---
date: 2026-12-29
title: "Gate NemoChonk Nano tools on the active atomic-engine build"
---

# 2026-12-29 — Gate NemoChonk Nano tools on the active atomic-engine build

**Context** The r16 adapter 5 release can serve tools with NemoChonk Nano.
An earlier build can use the same weights without tool support. This supersedes
the Nano tool restriction in [the Nano and Muse decision](2026-12-29-atomic-engine-nano-muse.md).

**Decision** Before installation, the Hub uses the explicit `tools: true` flag
on the Nano variant in `atomic-engine-v5-models`. Once Core lists matching
weights, the row shows tool support if any installed atomic-engine quant on it
supports tools. A shared llama.cpp file and staff picks cannot grant that flag.
Muse Glimmer remains text-only.

For chat and Agent the selected quant must advertise `capabilities.tools === true`
through `POST /models/atomic-engine/check`. The extension projects the verdict
into the provider list. The app discards saved tool grants at startup and
refreshes the list on engine changes. The settings editor, file probe cache
and previous thread cannot add permission. A missing verdict leaves tools off.

**Consequences** Both paths keep the default greedy sampler and pass Nano's
`low`, `high` or `max` through `chat_template_kwargs.reasoning_effort`.
Off maps to low. Agent still needs a served window of at least 32,768 tokens.
Tools may be temporarily unavailable until the first provider scan completes.

**Owner** team

[Extension](../../extensions/atomic-engine-extension/src/index.ts) ·
[Hub](../../web-app/src/lib/hub-installed.ts) ·
[Agent](../../web-app/src/lib/pi/effort.ts) ·
[Chat](../../web-app/src/lib/custom-chat-transport.ts)
