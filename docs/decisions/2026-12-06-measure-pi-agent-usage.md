---
date: 2026-12-06
title: "Measure built-in Pi agent usage"
---

# Measure built-in Pi agent usage

The desktop agent uses a dedicated IPC path. Ordinary chat instrumentation missed its activity, while the Launch screen already counted external Pi launches under `agent_run`.

| Question | PostHog event or filter |
| --- | --- |
| Who opened the agent? | Unique users of `atomic_agent_screen_viewed`. Break down by `agent_surface` (home, project or thread). |
| Who created a task? | `thread_created` with `is_agent_mode = true`. |
| Who sent messages, and how many? | Unique users or total events for `atomic_agent_message_sent`. Counts one acknowledged prompt, steer or follow-up. Commands handled locally are excluded. Queue entries can subsequently be cleared. |
| Did the runtime start and finish? | `chat_request_sent` and `chat_response_received` with `source = agent` and `engine = agent-ipc`. Join on `turn_id`. An execution may consume multiple user messages and tool rounds. |
| What happened during execution? | The response records outcome, duration, observed first output latency, reported tokens summed across assistant steps, tool counts and errors, retries and compactions. A missing terminal observation is `unobserved`. A client that closes mid-run can leave an unmatched request. |
| What was configured? | `atomic_agent_session_ready` records preparation time, thinking level, context window, approval mode and connector tool count before prompt dispatch. |
| Where did sends fail? | `atomic_agent_send_failed` groups failures by stage and error category. The existing `chat_send_blocked` covers the composer's missing-model gate. |
| How do users intervene? | `atomic_agent_action_requested` counts stop, stop retry, clear queue and compact requests. `atomic_agent_approval_resolved` records automatic and manual approval decisions. |

All events use the existing consent-aware queue. Tool names outside the built-in allowlist collapse to `other`. History hydration and pending approval replay do not count as new executions. Historical clients lack these events. Use app version when comparing adoption across the rollout.
