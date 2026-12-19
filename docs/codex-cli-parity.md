# Codex CLI transport parity

Protocol baseline:

- Codex For Copilot: `2987db25dc15b79cd22dc2ccc08f4c44b7db1351`
- Protocol `openai/codex`: `1009efd55b938f3e7c7e04d2ca19e4e54b2d389d` (`rust-v0.178.0`)
- Identity `openai/codex` release commit: `657a993cbee87acf52d14b758ce49dbd46d1b8eb` (`rust-v0.153.2`)
- WebSocket beta: `responses_websockets=2026-02-06`

## Baseline checklist

| Capability | Baseline | Target |
| --- | --- | --- |
| Official OpenAI Node SDK HTTP streaming | Existing | Preserve |
| SDK `ResponsesWS` transport | Existing | Encapsulate and harden |
| HTTP/WebSocket shared request body | Partial | Central request builder |
| `previous_response_id` append continuation | Existing, branch-cache based | Validate full request fingerprint and retain raw output items |
| Installation/session/thread/turn/window identity | Missing | Implement with explicit lifetimes |
| Stable `prompt_cache_key` | Missing | Stable per synthetic thread |
| Codex `client_metadata` | Missing | Canonical identity and turn metadata projection |
| Dynamic request headers | Partial fixed credential headers | Per request and per turn |
| WebSocket upgrade response headers | Missing | Read via the SDK Node socket adapter |
| `x-codex-turn-state` | Missing | Turn-scoped capture and replay |
| Connection reuse | Existing, keyed only by response ID | Session/endpoint/auth keyed manager |
| `generate:false` prewarm | Missing | Best effort with endpoint/session disable |
| Session-level HTTP fallback | Missing; global socket disposal | Per synthetic session |
| Request compression | Missing | SDK custom `fetch`, Codex backend only |
| Continuation recovery | Existing basic full replay | Preserve identity and prevent duplicate visible output |
| Structured transport telemetry | Partial | Add redacted timing and route fields |
| Attestation / Agent Identity | Not available | Deliberately not sent |
| Native Codex session IDs from VS Code | VS Code API limitation | Deterministic synthetic branch identity |

Protocol constants are centralized in `src/codexProtocol.ts` and carry the upstream commit reference.

The current baseline follows upstream `CodexResponsesMetadata`: the full turn
metadata object is canonical in `client_metadata["x-codex-turn-metadata"]`, while
flat client metadata and direct HTTP/WebSocket headers are compatibility
projections. The direct turn-metadata header deliberately excludes
`tool_namespaces_info`, whose size is bounded only by the selected tool catalog.

### Codex CLI 0.178.0 comparison

Compared against `openai/codex` `1009efd55b938f3e7c7e04d2ca19e4e54b2d389d`
(`rust-v0.178.0`). The WebSocket beta value is unchanged. Managed Responses
WebSockets classify structured API errors before considering HTTP fallback, and
handle the connection lifetime limit with at most one short, pre-output reconnect.
Effective model and model catalog ETag can also be observed from stream events;
the trace records only ETag presence, not its value. Handshake model metadata
does not invalidate a successfully completed response. This does not change
catalog cache invalidation or Turn State lifetime.

Managed WebSockets also honor the upgrade's `x-codex-websocket-max-message-bytes`
limit, when present. The extension measures the serialized frame before sending
and reports oversize requests locally without automatically retrying over HTTP.

`response.incomplete` is a terminal failure, not a transport failure or a
completed turn. The provider preserves the response ID, known reason, and
reported token usage while keeping already-streamed text visible. It does not
promote partial output to replay history or report an explicitly unfinished
tool item as a tool call. It does not retry, fall back, or issue a continuation
marker for the incomplete response.

`codex.rate_limits` on an official Codex stream is a refresh hint only. The
provider forwards at most one payload-free hint per stream attempt. The account
status bar ignores hints during an active refresh and limits hint-triggered
refreshes to once every 30 seconds. Explicit refreshes and account changes can
still queue a follow-up. The usage endpoint remains authoritative for displayed
rate windows and Credit budgets.

The extension budgets 8,096 serialized bytes for each turn-metadata projection.
When necessary it omits the optional tool namespace inventory and, if oversized
on their own, custom turn metadata overrides. The wire tool definitions and
request identity are unaffected. This is a local compatibility guard, not a
claim that the CLI drops tool inventory the same way.

## Implemented

- Truthful extension originator/version/User-Agent plus dynamic session, thread, installation, window, parent-thread, turn metadata, and request IDs.
- Shared typed HTTP/WebSocket request construction, stable per-thread cache key, canonical client metadata, raw output item retention, and strict request fingerprints.
- SDK `ResponsesWS` encapsulation, upgrade-header adapter, `response.metadata` Turn State capture, same-turn replay, stream serialization, idle timeout, connection reuse, prewarm, and incremental frames.
- Per-session automatic HTTP fallback, bounded connection/capability caches, connection-limit retry, continuation recovery without duplicate visible output, and credential/config invalidation.
- SDK custom-fetch timing and optional Zstandard request compression with one safe uncompressed retry.
- Focused protocol, identity, request, turn, HTTP, WebSocket, fallback, and compression smoke tests plus an opt-in real-backend benchmark.
- Canonical metadata snapshots with agent name, turn start time, parent/root turn
  hierarchy, and Native Tool Search namespace/function inventory.
- Safe user overrides for headers, flat client metadata, and turn metadata;
  credentials, transport invariants, WebSocket security fields, and Turn State
  remain protected. `Codex: Show Effective Protocol` writes a redacted view of
  the most recent effective projection to the extension log.

## Protocol profiles, client identity, and overrides

Protocol compatibility, client identity, and authentication identity are three
separate concerns. `protocolProfile` controls whether Codex session, thread,
turn, Turn State, cache-routing, metadata, and transport semantics are emitted.
`requestIdentityProfile` controls only what the client declares about itself.
Neither setting creates credentials or official Codex attestation.

`codexModelProvider.protocolProfile` defaults to `auto`. `auto` and
`codexCompatible` enable the Codex projection only for the official ChatGPT Codex
endpoint with Codex credentials; `minimal` disables it. `custom` is an explicit
opt-in for HTTPS-compatible gateways.

`codexModelProvider.requestIdentityProfile` defaults to `extension`, preserving
the existing `codex-for-copilot` originator, extension User-Agent/version,
`agent_name`, and source. `neutral` removes those branding fields without
removing protocol identity or Turn State. `custom` uses only
validated configured identity fields. Its values are printable ASCII and are
bounded to 128 bytes, except User-Agent, which is bounded to 512 bytes.

The extension never declares itself as an OpenAI first-party client. There is no
Codex CLI identity profile, and a stored `codexCliCompatible` value falls back
to `extension`. Custom identity fields, `headerOverrides` for `originator` and
`User-Agent`, and `agent_name` metadata overrides (including a replacement
`x-codex-turn-metadata` value) are ignored when they name a Codex, OpenAI, or
ChatGPT client (a leading word or `product/version` token starting with `codex`,
`openai`, or `chatgpt` other than `codex-for-copilot`) or a Codex agent path
such as `/root`. A replacement `x-codex-turn-metadata` value must be a JSON
object. This holds even with `allowUnsafeProtocolOverrides`.

Useful orthogonal combinations include:

| Protocol + identity | Meaning |
| --- | --- |
| `auto + extension` | Current default behavior |
| `auto + neutral` | Codex protocol without extension branding |
| `custom + custom` | Explicit HTTPS gateway with a custom declaration |
| `minimal + neutral` | Minimal Responses protocol without branding |

The identity selection has no authority over protocol semantics. For example,
`minimal + custom` never turns Codex protocol fields back on.

Overrides are applied to the canonical snapshot before the body/header
projections are created. Safe mode accepts extra metadata and non-protected
headers. `allowUnsafeProtocolOverrides` additionally permits generated identity
fields to be replaced for protocol testing, but it never permits settings to
replace authentication, account identity, `x-codex-turn-state`, HTTP transport
invariants, or `Sec-WebSocket-*` fields. Extra client metadata follows upstream's
16-entry, 64-byte key, and 128-byte string-value limits.

The fixed precedence is: generated protocol semantics, resolved request
identity, safe protocol overrides, opted-in unsafe protocol overrides, then
restoration of credentials, Turn State, WebSocket security, and transport
invariants. Attestation and internal agent-authentication headers are always
rejected. Thus CLI compatibility is a client declaration only; it does not
provide Codex attestation or represent an authenticated official Codex CLI.

## Latency and continuation behavior

The provider records a redacted latency trace from the entry of
`provideLanguageModelChatResponse` through completion. It includes setup, model
resolution, conversion, branch resolution, identity resolution, connection,
prewarm, request-created, first-visible, and completion timing. The accompanying
context is restricted to counts and enums such as cache state, transport origin,
request bytes, tool count, tool-schema byte count/cache state, request-build time,
and service tier. It never contains prompt content,
tool arguments or results, credentials, Turn State, or reasoning content.

Tool-loop diagnostics keep the provider/VS Code boundary explicit. For every
reported call, `toolArgumentsDoneToReportedMs` measures complete-argument
delivery into `progress.report`. When the matching tool result returns in the
next provider request, `reportedToResultObservedMs` measures the whole external
interval and `responseCompletedToResultObservedMs` isolates the portion after
the prior provider response completed. `resultObservedToRequestSentMs` then
measures continuation dispatch. The provider has no stable callback for tool
start, tool completion, or renderer paint, so the post-completion interval is
reported as VS Code Chat tool-loop time rather than attributed to transport or
the extension.

Stable tool definitions are converted into a bounded immutable cache keyed by
tool order, names, descriptions, and input schemas. Each lookup verifies the
current canonical tool signature before reusing an object-identity entry, so an
in-place name, description, or nested schema change rebuilds the definition and
branch-envelope tool signature. The cache serves both the Responses request
builder and branch-envelope tool signatures. It retains cloned schema definitions
and aggregate byte counts only; no input, prompt, tool output, or raw tool-result
content is cached.

Model discovery uses a bounded stale-while-revalidate cache:

| Cache state | Request behavior |
| --- | --- |
| Fresh, up to 10 minutes | Return the discovered models without a `/models` request. |
| Stale, up to 1 hour | Use the existing models immediately and run one background refresh. |
| Cold or expired | Wait for discovery once; discovery failure falls back for 60 seconds. |
| Selected `codex::` model ID | Parse the trusted provider ID directly for chat requests, including configured aliases, without waiting for `/models`. |
| Exact `Model not found` | Invalidate the scoped cache, temporarily hide the rejected model, and refresh the directory in the background. |

For compatible ChatGPT Codex WebSocket sessions, model discovery may schedule one
45-second idle preconnection per endpoint/account/auth scope. The empty handshake
contains authentication, account, the resolved client identity, and the WebSocket beta header,
but deliberately omits synthetic installation, session, thread, and turn identity.
The next formal request claims that socket and supplies its actual identity. A
`generate:false` prewarm remains an explicit experimental option with a 400ms
independent budget. `auto` skips it and relies on idle handshake preconnection,
because the live Codex backend probe observed a bounded prewarm timeout. When
explicitly enabled, a timeout discards that socket and a fresh formal request
proceeds without duplicate output.

### Tool result continuation

`CodexContinuationSnapshot` is the shared state model for the branch store and a
managed WebSocket session. It records the full request, completed response ID,
raw response items, semantic request fingerprint, and turn ID after every
successful response.

The provider can attempt a tool-output-only append with `previous_response_id`
on an eligible reused managed WebSocket. HTTP, incompatible history or envelopes,
and a cached capability rejection use full replay. A rejected incremental request
can recover with full replay before visible output. The replay preserves the
matching `function_call` and prior raw output, including encrypted reasoning for
`store: false` workflows. In five historical bounded WebSocket probes, the backend
rejected standalone tool-output continuation and the full replay succeeded. This
was observed on GPT-5.5. On 2026-12-18, one `gpt-6.3-astra` WebSocket probe
accepted one appended tool output with `previous_response_id`, without full
replay or HTTP fallback. This single result does not establish support across
models or tool loops; existing recovery remains in place.

The local suite covers a model-generated single-tool loop, full replay shape,
no duplicate tool-call reporting, stale-model non-blocking behavior, preconnection
claiming, and bounded prewarm recovery. The existing real-backend benchmark table
above remains the recorded transport baseline; new provider-level latency numbers
must be measured against the same model, prompt, and network conditions rather
than inferred from local mock timings.

## Approximate

- VS Code does not expose a stable chat session identifier. Session/thread/fork identity is inferred from append-only `ResponseBranchStore` history with a TTL.
- WebSocket preconnection can be scheduled after model discovery or while a formal request is being prepared. It is keyed only by endpoint/account/auth compatibility, so the idle handshake needs no VS Code chat/session identity; the formal request claims that socket and supplies its synthetic identity.
- `generate:false` is best effort. Unsupported sessions disable it without changing the selected transport.

## VS Code API limitations

- The provider cannot obtain a canonical Chat session ID or branch event from the stable `LanguageModelChatProvider` API.
- The provider cannot report raw usage into VS Code's internal context-window widget.
- Only VS Code-supported text, thinking, and tool-call parts are emitted; other response items remain internal continuation state.

## Official identity limitations

- The extension does not send `x-oai-attestation`, Agent Identity, `x-openai-subagent`, memory-generation, Responses Lite, or FedRAMP headers.
- The `ResponsesWS` upgrade adapter depends on the public SDK Node adapter's `platformSocket`; its focused test fails clearly if that surface changes.

## Validation commands

```text
npm run check
npm run test:codex-parity
npm run test:smoke
npm run compile
CODEX_BENCHMARK_BACKEND=1 npm run test:benchmark-backend
CODEX_BENCHMARK_BACKEND=1 npm run test:benchmark-provider
```

Live probes and benchmarks default to `gpt-6.3-astra`. `CODEX_TEST_MODEL`
may select another GPT-6 or newer model. Historical benchmark tables retain
the original model and measurements.

The transport benchmark prints median/p95 first-visible and total latency, request/compressed bytes, request-build time, schema-cache hit rate, connection reuse rate, and fallback rate. The provider benchmark exercises `CodexModelProvider` from entry through completion and reports provider-to-first-visible, model resolution, full request preparation (schema lookup, envelope construction, and branch fingerprinting), request-to-created, created-to-first-visible, and total timing. Its `provider-websocket-preconnected` scenario waits for an identity-free handshake and asserts that the formal request claims that exact idle socket before timing it. Use `CODEX_BENCHMARK_LABEL` to distinguish baseline and candidate runs.

## Real-backend benchmark

Model: `gpt-5.5`. Samples: 10 per scenario. Results vary with backend load, so these values describe this run rather than a service-level guarantee.

| Candidate scenario | First visible median / p95 | Total median / p95 | Median request bytes | Reuse | Fallback |
| --- | ---: | ---: | ---: | ---: | ---: |
| HTTP short | 1805 / 2329 ms | 1943 / 2524 ms | 981 | 0% | 0% |
| WebSocket fresh | 2260 / 3629 ms | 2374 / 3750 ms | 1045 | 0% | 0% |
| WebSocket prewarm | 1915 / 2885 ms | 2045 / 3011 ms | 1072 | 100% | 0% |
| WebSocket reused continuation | 1748 / 5482 ms | 1973 / 7390 ms | 1132 | 100% | 0% |
| HTTP long history | 1474 / 2269 ms | 1678 / 2462 ms | 35,536 | 0% | 0% |
| HTTP large compressed | 1763 / 3873 ms | 1881 / 4020 ms | 160,983 → 560 | 0% | 0% |

The locked pre-change commit was also run 10 times for the directly comparable HTTP scenarios:

| Scenario | Baseline first visible median / p95 | Candidate first visible median / p95 | Baseline total median / p95 | Candidate total median / p95 |
| --- | ---: | ---: | ---: | ---: |
| HTTP short | 1439 / 5580 ms | 1805 / 2329 ms | 1822 / 5999 ms | 1943 / 2524 ms |
| HTTP long history | 1065 / 2200 ms | 1474 / 2269 ms | 1370 / 2501 ms | 1678 / 2462 ms |

The candidate HTTP median was slower in this sample, while p95 was substantially better for the short request and similar for the first long-history run. An immediate candidate rerun also showed backend variance (short 1898/2463 ms; long 1676/6956 ms first-visible median/p95). Because the request semantics now include Codex identity, cache key, and continuation metadata, the old and new HTTP payloads are not byte-identical. The historical prewarm candidate improved fresh WebSocket median first-visible latency by about 15%, but the current default `auto` skips speculative `generate:false` requests after a live timeout observation; explicit `enabled` remains available for controlled measurement. Compression remains thresholded rather than forced for small requests.

### Full Provider-path run

Model: `gpt-5.5`. Samples: 10 per scenario. This run uses the full provider
path and the same minimal `OK` workload for every scenario. It is not directly
comparable to the earlier transport-only table.

| Scenario | Provider-to-first-visible median / p95 | Total median / p95 | Model resolution median | Request preparation median | Median request bytes | Reuse |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| First HTTP request | 2642 / 4962 ms | 2723 / 5456 ms | 316 ms | 0.073 ms | 991 | 0% |
| Direct selected-model HTTP | 1756 / 3073 ms | 1874 / 3175 ms | 0 ms | 0.025 ms | 991 | 0% |
| WebSocket, verified preconnected | 1774 / 2698 ms | 1842 / 2908 ms | 0 ms | 0.038 ms | 1055 | 0% |
| WebSocket, previous-response reuse | 1698 / 2194 ms | 1806 / 2257 ms | 1 ms | 0.042 ms | 1061 | 100% |

The direct selected-model path removes the model-directory wait from this
workload. The remaining first-visible time is dominated by backend request and
generation phases rather than local request preparation, which remains below
0.1 ms at the median for this no-tool workload.

## Real-backend functional validation

Set `CODEX_TEST_NATIVE_TOOL_SEARCH=1` when running `npm run test:real-backend` to opt into a hosted Tool Search probe. It verifies the server-side search and load events, a namespaced deferred function call, and the function-output continuation. It uses the selected model and local Codex credentials, so it is intentionally not part of the default smoke suite. For example in PowerShell: `$env:CODEX_TEST_MODEL='gpt-6.3-astra'; $env:CODEX_TEST_NATIVE_TOOL_SEARCH='1'; npm run test:real-backend`.

- `gpt-5.5`, HTTP, low reasoning, disabled prewarm: initial response succeeded; `store: false` ordinary continuation rejected `previous_response_id` and recovered to `PONG` with full input.
- `gpt-5.5`, WebSocket, medium reasoning, enabled prewarm: identity-free preconnection was claimed by the formal request, the 400 ms prewarm timed out and was discarded, and the next turn reused the response session without fallback.
- `gpt-5.5`, `auto`, high reasoning, auto prewarm: `skipped-auto` was recorded, the preconnected socket was claimed, and the next turn reused the response session without fallback.
- `gpt-5.5`, WebSocket tool loop, disabled prewarm: 5/5 side-effect-free probes rejected standalone incremental tool output and recovered via full replay with one initial tool call and no duplicate output.
- `gpt-5.6-sol`: HTTP initial and WebSocket prewarm + reused continuation passed.
- `auto`: a deliberately unavailable direct WebSocket route fell back to HTTP for only that session and completed successfully.
