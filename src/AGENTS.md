# Source Guidelines

## Purpose

`src/` contains the VS Code provider runtime: configuration loading, credential resolution, model discovery, request execution, and usage reporting.

## Key Files

- `config.ts`: user-facing settings normalization, including transport policy.
- `provider.ts`: VS Code `LanguageModelChatProvider` implementation and logging.
- `extension.ts`: activates the provider, auth integration, account-management commands, and protocol diagnostics.
- `responsesClient.ts`: shared request builder and the HTTP/WebSocket transport facade for Responses streaming.
- `convertMessages.ts`: conversion from VS Code chat messages into Responses input items.
- `responseBranchStore.ts`: in-memory branch reuse cache keyed by normalized request envelope and transcript prefix.
- `auth/codexAuthenticationProvider.ts`: bridges saved ChatGPT OAuth credentials into VS Code's Authentication session registry.
- `auth/codexAccountIdentity.ts`: extracts ChatGPT user, workspace, and profile identity claims used to safely distinguish saved account owners.
- `codexWebSocketSession.ts`: serializes managed WebSocket streams and preserves safe continuation state.
- `models.ts`: upstream model discovery and provider model shaping.
- `codexModelCache.ts`: bounded stale-while-revalidate cache for discovered provider models.
- `codexLatency.ts`: redacted provider-to-response stage timing and derived latency metrics.
- `codexContinuation.ts`: shared full-request/response snapshot for branch recovery and managed WebSocket continuation.
- `codexToolSchemaCache.ts`: bounded immutable conversion cache for stable tool definitions and branch signatures.

## Constraints

- Logger filtering must precede lazy field evaluation and sanitization, follow live sink log levels, and preserve legacy test-sink payloads.
- Tool boundaries may use larger bounded synchronous text batches; normal playback and completion-drain pacing must remain unchanged.
- Tool-call telemetry must reuse the stable serialization of sanitized replay arguments and avoid scheduling or hashing diagnostics when Trace is disabled.
- Keep provider-visible callback semantics transport-agnostic: HTTP and WebSocket must report the same deltas and terminal events.
- Retry the explicit temporary server-overload response only before visible output, with bounded backoff and cancellation; reset provider attempt state and never replay visible tool calls.
- Keep ChatGPT Codex compatibility logic centralized in `responsesClient.ts`, `config.ts`, and `secrets.ts`; do not duplicate header or base URL normalization across call sites.
- Native ChatGPT OAuth sign-in state must be exposed through the `codex-for-copilot` VS Code AuthenticationProvider and emit added, changed, or removed session events when the credential revision changes. Session `accessToken` values are opaque placeholders: never put a ChatGPT access or refresh token in an AuthenticationSession, because any extension the user approves can read it.
- Local Codex account keys are opaque storage identities. Reuse one only for a verified matching ChatGPT user plus workspace (or legacy email plus workspace); never deduplicate by workspace ID alone.
- Account selection UI must use readable email, source, and state labels. Show a concise remote workspace fingerprint in details when available, but never opaque local account keys or full remote IDs.
- The loopback OAuth URL uses `localhost` but follows the upstream registered flow by binding `127.0.0.1`; callback responses must close browser connections, and server cleanup must never block credential persistence.
- Keep the authorization endpoint and scopes synchronized with `openai/codex` `codex-rs/login/src/server.rs`; the current endpoint is `/oauth/authorize`, not the legacy `/authorize` path.
- Keep Responses tool conversion and request-field shaping in `codexRequestBuilder.ts`; transport code consumes its shared request output rather than maintaining a second conversion path.
- Keep one user-visible `#webSearch` tool. Codex models intercept it into the hosted `web_search` tool, so its `{ query }` schema must never enter Codex function tools or Native Tool Search. Other models execute it through `hostedTools/webSearchExecutor.ts`, which runs one isolated streamed Responses request and must not join conversation continuation, branch reuse, or Native Tool Search. The Codex backend rejects non-streaming requests, so the fallback must go through `streamResponseText` rather than a one-shot `responses.create` call.
- WebSocket requests must send `response.create` payloads without the HTTP-only `stream` field.
- When `transport` is `auto`, only fall back to HTTP for transport availability failures, not for successful in-band model responses.
- A `Model not found` response for the requested model is an in-band model error, not a transport failure; surface it without an HTTP retry.
- Conversation reuse is allowed only for append-only transcript growth with an identical shared-builder request fingerprint; input, prior-response IDs, cache routing, and turn metadata are excluded, while model settings, tools, and schema changes must bust reuse.
- Stored fingerprint wrappers require `protocolSettings` and `requestFingerprint`, allow the builder's optional `clientIdentity`, and reject other fields. Preserve exact envelope matching and snapshot request-fingerprint validation for stateful markers.
- Request-compression capability is endpoint-normalized, TTL-bounded, and reset for connection configuration or credential changes; only an explicit Content-Encoding rejection may disable it.
- Both transports must convert a rejected `previous_response_id` into a continuation miss so the provider can retry once with the full input history.
- Tool-result continuations may send only appended `function_call_output` items with `previous_response_id` on an eligible managed WebSocket. HTTP, socket changes, history forks, incompatible envelopes, and cached capability misses must retain the full `function_call` plus `function_call_output` replay.
- Preserve configured `instructions` verbatim when tools are provided; tool definitions and the model determine tool-call ordering.
- Capture function-call metadata from `response.output_item.added` and report it once at `response.function_call_arguments.done`, preferring the captured non-empty name; retain `response.output_item.done` only as a deduplicated compatibility fallback.
- Never replay a `function_call` with an empty call ID or name. Drop its matching `function_call_output`, but retain standalone valid tool outputs used by normal continuation flows.
- Preserve each Responses reasoning item's identity when creating VS Code thinking parts. Once visible text starts, do not insert later reasoning parts into that text stream.
- Latency traces may include timestamps, counts, transport state, and request byte sizes, but never prompt text, tool arguments or results, credentials, Turn State, or reasoning content.
- Model discovery may block only for a cold or expired cache entry. Fresh entries are returned directly; stale entries remain usable while one background refresh is in flight, and failed background refreshes must retain the stale entry.
- Model discovery must project the resolved request identity onto credential headers, matching Responses request identity semantics.
- Context mode defaults to auto; standard and long publish one global budget for Agents, while auto preserves the Chat picker and advertises its maximum. The optional percentage override applies to discovered and fallback budgets.
- A valid selected `codex::` model ID resolves directly for chat requests; only untrusted, disabled, or temporarily unavailable IDs require a model-directory lookup.
- `generate:false` prewarm is strictly opt-in and best effort: `auto` skips speculative work, while an enabled prewarm has a short independent budget, must not cancel the formal request, and a timed-out prewarm socket must be discarded before the formal request starts.
- An idle WebSocket preconnection is keyed only by endpoint/account/auth compatibility, carries no synthetic request identity, and must be short-lived, bounded, and claimed by at most one formal thread request.
- Latency context is a fixed whitelist of timing-safe counts and enums; never pass raw transport event payloads or request data into it.
- Tool schema caching may retain only cloned function definitions, semantic signatures, and byte counts. It must never cache user input, tool output, prompt content, or raw tool-result data.
- Branch Store owns ordinary conversation continuation snapshots. A managed WebSocket may retain only its short-lived prewarm snapshot; it must not independently choose ordinary or tool-result continuation.
- Fork diagnostics must use redacted item summaries only. Provider-validated ordinary appends and eligible WebSocket tool-result appends may retain their explicit `previous_response_id`; all other tool-result requests must omit it.
- Request diagnostics must distinguish ordinary `previous_response_id` reuse, WebSocket tool-result incremental continuation, and tool-result full replay. Thinking Effort may arrive through `modelOptions`; support recognized reasoning and thinking shapes while logging only the resolved enum and its source.
- Account usage must normalize server-provided Credit budgets from root `spend_control.individual_limit` and rate-limit buckets, plus balances and rate-limit windows, before display selection. Do not infer account usage from plan names or label a Credit budget with an unsupported billing period.
- Account-usage fetches must apply the configured request identity headers after credential headers, matching model discovery and Responses requests.
- Account-usage refreshes must re-run after an account switch that arrives mid-refresh. Only the active account may use refresh-and-retry authentication; inactive accounts use their stored token once so listing limits cannot rotate or reject their refresh credentials.
- A complete workspace Credit budget is the compact account-usage display; all remaining rate limits and Credit budgets must remain visible in the details tooltip.
