---
date: 2026-12-16
title: "Replace ChatGPT request adaptation in both clients"
---

# 2026-12-16 — Replace ChatGPT request adaptation in both clients

- **Context**
  [Issue #523](https://github.com/AtomicBot-ai/Atomic-Chat/issues/523) identifies the upstream
  authors and source files for the former ChatGPT instruction prefix, tool schema handling
  and diffusion argument builder. The old diffusion module described a port through the
  Rust plugin. The [core change](https://github.com/AtomicBot-ai/atomic-chat-core/commit/21656c6c9176b390793adcd47cb43b07c1ee31b1)
  replaces the diffusion and ChatGPT adapters together.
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
