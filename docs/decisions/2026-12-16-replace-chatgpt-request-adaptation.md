---
date: 2026-12-16
title: "Replace ChatGPT request adaptation in both clients"
---

# 2026-12-16 — Replace ChatGPT request adaptation in both clients

- **Context**
  In [#523](https://github.com/AtomicBot-ai/Atomic-Chat/issues/523), Unsloth AI identified
  similarities to Unsloth Studio in the ChatGPT instruction prefix and tool schema handling.
  The September [diffusion](2026-09-10-generate-images-locally-with-stable-diffusion-cpp-in-its-own-plugin.md)
  and [Metal recovery](2026-09-10-pin-the-text-encoder-to-cpu-under-metal-and-restart-on-cpu-after-a-ggml-abort.md)
  records also cite Studio. The former diffusion module described its argument builder as a port
  through the Rust plugin. Statements about other features reusing an approach do not establish
  the origin of these implementations.
- **Decision**
  Replace the instruction text and walk a private copy of each function schema with an explicit
  work list. Only schema keywords can introduce work. This keeps defaults and examples intact.
  Apply the same request contract in atomic-chat-core, where diffusion now runs.
- **Consequences**
  The prefix sent to ChatGPT changes. System and developer messages retain their order.
  The Rust fixture generators for the shim and the ChatGPT route supply the expected requests
  for both repositories. This change covers the current source trees and test data.
- **Owner**
  Team.
- **Links**
  [ChatGPT provider](2026-08-27-connect-a-chatgpt-subscription-as-a-model-provider.md),
  `src-tauri/src/core/server/chat_to_responses_shim.rs`,
  `tests/fixtures/core-contracts/{chat-to-responses-shim,chatgpt-route}`.
