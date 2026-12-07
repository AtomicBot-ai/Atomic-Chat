---
date: 2026-12-07
title: "Bound individual Pi generations and preserve interrupted turns"
---

# Bound individual Pi generations and preserve interrupted turns

The built-in Pi agent shares a local server with the model picker. A Windows user saw a long reasoning stream end without a final choice, followed by requests for a model that had no running session.

Pi holds its model through the agent turn so a picker switch can wait for tools and generation to settle. Submissions join outstanding switches and check the chosen engine for the exact local model. Each local generation defaults to 16,384 output tokens. Assistant and engine settings can supply a limit, and Pi applies the remaining context window to every request. Numeric reasoning budgets leave up to 1,024 tokens for the answer. Template-native effort levels retain their engine semantics.

When a clean length stop or a stream missing its finish reason leaves partial text or reasoning, Pi can continue once in the same run. A hidden continuation instruction lets the next request use the saved work. A request-only projection preserves reasoning-only output on the OpenAI-compatible transport. The transcript retains the original stop reason. A repeated interruption, an empty reply or a partial tool call leaves the decision to the user. Pi suppresses its three default replays of a missing-finish error. Interrupted streams still report a Sentry diagnostic with the model, engine and available numeric limits and usage, under the existing telemetry consent.

The offline transport fixture checks the next provider request for partial reasoning and exercises successful recovery, repeated interruption and an empty stream.
