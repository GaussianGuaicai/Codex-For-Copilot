# Test Guidelines

## Purpose

`test/` contains focused integration-style checks for request shape, transport behavior, and live backend probes.

## Key Files

- `smokeResponsesClient.mjs`: local mock coverage for HTTP transport, WebSocket transport, WebSocket-to-HTTP fallback, and reasoning-item identity.
- `smokeAccountLimitsView.mjs`: account-limits view coverage proving it reports usage without switching accounts.
- `smokeAuth.mjs`: local coverage for OAuth credential parsing, multi-owner account storage, token refresh, and the VS Code authentication-session lifecycle.
- `extensionHostSmoke.cjs`: asserts the manifest declares the Codex VS Code AuthenticationProvider before exercising the language-model boundary.
- `smokeCodexRequestBuilder.mjs`: request-shape coverage, including configured-instruction preservation for requests with function tools.
- `smokeProviderFallback.mjs`: local mock coverage for provider recovery, unavailable-model handling, full-input replay for tool-result continuations, and interleaved reasoning/text presentation.
- `smokeCodexWebSocketLifecycle.mjs`: managed WebSocket handshake, prewarm, incremental request, full tool-replay request shape, and reasoning-item identity coverage.
- `smokeConversationReuse.mjs`: local semantic coverage for append detection, stable serialization, branch reuse invalidation, and malformed tool-history filtering.
- `smokeCodexLatency.mjs`: deterministic coverage for redacted provider latency stage accounting.
- `smokeCodexModelCache.mjs`: deterministic stale-while-revalidate model-cache coverage without sleeps.
- `smokeReasoningEffort.mjs`: model catalog coverage for Thinking Effort and Context Size picker metadata.
- `smokeCodexToolSchemaCache.mjs`: bounded, order-aware, immutable tool-schema cache coverage.
- `smokeCodexPrewarmBudget.mjs`: local recovery coverage for a timed-out `generate:false` prewarm.
- `smokeCodexPreconnection.mjs`: local identity-free handshake and formal-request socket-claim coverage.
- `smokeCodexTurnLifecycle.mjs`: branch turn identity and continuation-snapshot clone coverage.
- `realBackendProbe.mjs`: live ChatGPT Codex backend probe using local credentials, including opt-in real function-call continuation validation.
- `benchmarkProviderBackend.mjs`: opt-in real-backend benchmark from provider entry through first visible output and completion.
- `extensionHostSmoke.cjs`: Extension Development Host coverage for model selection, streamed tool calls, and compatible full-replay tool-result recovery.
- `runExtensionHostSmoke.mjs`: isolated-profile runner for the Extension Development Host smoke through the VS Code CLI.

## Constraints

- Logger tests must cover disabled field evaluation, live level changes, lazy-field redaction, and structured single-argument writes.
- Boundary batching tests must verify fewer reports without losing text, splitting surrogate pairs, retaining timers, or changing subsequent normal playback.
- Provider integration must cover large sanitized arguments, multiple tool boundaries, live Trace gating, and deferred telemetry based on the immutable serialized replay snapshot.
- Prefer narrow transport semantics checks over broad suites.
- Authentication smoke coverage must verify that a native ChatGPT sign-in adds a VS Code session, a token refresh changes it, and sign-out removes it, and that no session carries a stored ChatGPT access token.
- Authentication smoke coverage must preserve distinct local storage keys for different ChatGPT users sharing a workspace, while re-importing one verified owner updates its existing key.
- Inactive-account usage reads must use stored credentials without invoking the refresh-and-retry path; only the active account may refresh while loading account limits.
- Authentication-provider session enumeration must use stored snapshots so account switching never refreshes unrelated credentials.
- Logging smoke coverage must assert local account keys are hashed alongside existing credential and request identifier redaction.
- Loopback OAuth smoke coverage must verify the callback response closes the browser connection, success is shown only after credential persistence, token-exchange failures reach the browser, and login completion is not blocked by callback-server cleanup.
- Keep HTTP and WebSocket assertions aligned so transport parity regressions are caught in one place.
- Overload retry coverage must include SDK WebSocket errors, managed connections, exhaustion, cancellation, visible output, and non-overload failures.
- Web Search coverage must prove Codex strips the `{ query }` schema into the hosted `web_search` tool, the fallback executor sends one isolated streamed (`stream: true`) hosted `web_search` request, and returned sources are sanitized and deduplicated.
- An in-band `Model not found` error for the requested model must not make `auto` issue an HTTP fallback request.
- Keep branch reuse semantics deterministic: append-only reuse, fork reset, and tool-change busting should be covered by local smoke tests.
- Stateful-marker coverage must accept optional `clientIdentity` fingerprint metadata while rejecting unknown wrapper fields, changed identities, and tampered snapshot requests in `smokeConversationReuse.mjs`.
- Settings that alter the Responses request envelope, including service tier and output limits, must force full-input replay without `previous_response_id`.
- Compression tests must distinguish explicit encoding rejection from ordinary Responses `400`/`422` errors, which must not disable future compressed requests.
- A full replay containing `function_call_output` must retain its matching `function_call` and omit `previous_response_id`, including after managed WebSocket incremental processing.
- Fork-reuse diagnostics must never expose message content; assert redacted type/role/byte/hash summaries instead. A managed WebSocket must preserve a Provider-validated ordinary append's explicit `previous_response_id` and report it in transport metrics.
- Reasoning-option tests must prove recognized `modelOptions.thinking` shapes override the model's default effort, and request diagnostics must identify tool-output full replay separately from ordinary prior-response reuse.
- A model-generated tool-loop test must verify the first tool call is emitted once and the following tool result is replayed with its matching call.
- The Extension Development Host smoke must exercise `vscode.lm.selectChatModels()` and a complete tool-call/result loop, so the provider-facing VS Code API boundary is covered separately from direct provider tests.
- Extension Host smoke assertions must select and validate the intended Codex model without assuming VS Code exposes no additional provider models.
- The Extension Development Host smoke pins the `extension` request-identity profile and asserts its generated `User-Agent`, `originator`, and `version` headers; restore that setting after each run.
- Repeated reasoning deltas for one Responses item must retain one thinking-part ID, and reasoning that arrives after visible text must not interrupt the text sequence.
- Complete function calls must be reported from `response.function_call_arguments.done` before later text, using the non-empty `output_item.added` name when the early event omits it; `response.output_item.done` must not duplicate the tool call.
- Malformed historical function calls and their matched outputs must be excluded, while valid standalone tool outputs remain available for continuation.
- Live backend probes should stay opt-in and credential-dependent; local smoke tests must remain self-contained.
- Provider benchmarks must instantiate `CodexModelProvider` and report redacted latency traces, not infer provider cost from transport-only timings.
- Real tool-continuation probes must use a side-effect-free test tool and must report only aggregate outcomes, never credentials, prompt content, tool arguments, or tool output.
- Latency tests must use deterministic timestamps or mocks; do not introduce sleeps to assert timing behavior.
- Model-cache tests must prove cold blocking, fresh reuse, stale immediate return, and single-flight background refresh with deterministic promises.
- Context coverage must verify the auto default, standard, long, and auto metadata, percentage overrides and fallback; Extension Host must assert the default auto budget and observe updated budgets after settings changes.
- Provider-level stale-cache coverage must hold the refresh pending and prove `/responses` proceeds before the refresh resolves.
- Provider coverage must prove a valid selected `codex::` model ID reaches `/responses` without waiting for a cold `/models` lookup and still applies a configured alias.
- Tool-schema tests must cover first-build miss, repeat-build hit, order-sensitive invalidation, immutable cached definitions, and same-object semantic mutation invalidation.
- Prewarm timeout tests must prove that an explicitly enabled prewarm uses a new formal-request socket and streams once; `auto` must skip speculative prewarm without a test sleep.
- Prewarm continuation-miss tests must prove a safe canonical replay emits no failed-response callback from its discarded attempt.
- Preconnection tests must prove a single upgrade, no synthetic identity in the handshake, and identity only on the formal `response.create` request.
- The `provider-websocket-preconnected` benchmark must wait for the idle handshake and assert a `preconnected` formal connection origin before recording the timed request.
- Continuation state tests must prove snapshot mutation cannot leak back into the stored branch state.
- Account-usage smoke tests must cover root `spend_control.individual_limit` precedence over additional model windows, rate-limit-bucket Credit budgets, dynamic server-provided rate-window labels, legacy balance fallback, and malformed Credit-budget fallback without a real account request.
- Account-usage request smoke coverage must verify configured identity headers override the credential-default user agent.
- Usage-limit messages and the account-limits view must never suggest or offer switching accounts as a way past a limit; account switching stays in its own command.
