# Changelog

This changelog is maintained by Release Please from Conventional Commit titles merged into `master`.

## [1.10.6](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.10.5...v1.10.6) (2026-12-18)


### Bug Fixes

* Align Codex Responses protocol with 0.178.0 ([#141](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/141)) ([e3c591d](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/e3c591d5eb30e32c99d09eda09e48eb66a84a14e))

## [1.10.5](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.10.4...v1.10.5) (2026-12-15)


### Bug Fixes

* Improve Agent startup and WebSocket recovery ([#138](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/138)) ([55da318](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/55da3183096f12f1877257017dbbe17b449cb542))
* Improve continuation recovery after response misses ([#136](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/136)) ([b07572a](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/b07572a3ec4bee47c3c9080560ddd575cedbceb9))

## [1.10.4](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.10.3...v1.10.4) (2026-11-24)


### Bug Fixes

* Improve Codex sign-in and account import in Remote Development ([#134](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/134)) ([ffb4d54](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/ffb4d54f8188bc1d600be3ba3cf95c73869ba8ba))

## [1.10.3](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.10.2...v1.10.3) (2026-11-19)


### Bug Fixes

* Default context window mode to auto ([#131](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/131)) ([c27c740](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/c27c740ee78a946aeb06225e3579e3ad452f1f61))
* Update auto context extension host test ([#133](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/133)) ([878bfd5](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/878bfd5e00513218b766726533f2a0812769cc0a))

## [1.10.2](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.10.1...v1.10.2) (2026-11-19)


### Bug Fixes

* Add configurable context window budgets ([#129](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/129)) ([6a80bb6](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/6a80bb6b8ee836e046c7d852f67a91879e13c91b))

## [1.10.1](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.10.0...v1.10.1) (2026-11-12)


### Bug Fixes

* Retry transient server overloads ([#127](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/127)) ([1601386](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/16013861005d422e4da30b74a24909f116c75d4d))

## [1.10.0](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.9.9...v1.10.0) (2026-11-04)


### Features

* preserve cache across confirmed Thinking Effort changes ([#123](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/123)) ([063027b](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/063027bc3e4a401295d4a550bcc4b433af061dc9))


### Bug Fixes

* Add Agents window setup walkthrough ([#124](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/124)) ([40c3f6e](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/40c3f6e69009af407a2c14e8cad95606f8197a0f))
* Fix stateful marker reuse with client identity ([#126](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/126)) ([c3a9aae](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/c3a9aae08065502640490d3b149a17a1326ad25d))

## [1.9.9](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.9.8...v1.9.9) (2026-10-23)


### Bug Fixes

* preserve pending stateful continuations beyond cache TTL ([#120](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/120)) ([060484b](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/060484b4f76853f6d75871057de5f3ac46dd14e1))
* respect Retry-After in streamed rate-limit errors ([#122](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/122)) ([de693dc](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/de693dca6b58ff68702eb200be4fc2ad8c82960a))

## [1.9.8](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.9.7...v1.9.8) (2026-10-13)


### Bug Fixes

* classify Codex quota and rate limit errors for VS Code Chat ([#112](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/112)) ([080bb97](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/080bb97f986df5f6b4fca3d4173fa45093278c77))
* stop repeated token counts on unsupported endpoints ([2cc90c6](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/2cc90c6bb0369aa5dc766bef1da67c24cff83bd3))
* **websocket:** preserve tool continuation and proxy cache affinity ([#114](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/114)) ([9677208](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/9677208fe2e5800579c0877e6c56f9c684ac21b7))

## [1.9.7](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.9.6...v1.9.7) (2026-09-30)


### Bug Fixes

* **auth:** preserve account IDs from nested JWT claims ([#110](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/110)) ([63bf1a8](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/63bf1a8174a4884c252c75d2f3cb8a8dda898f09))


### Performance Improvements

* **streaming:** reduce tool-call presentation overhead ([#109](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/109)) ([10a7757](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/10a775776f7e05d4580c9e7653b5c0efb6ea0b4b))

## [1.9.6](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.9.5...v1.9.6) (2026-09-28)


### Bug Fixes

* **auth:** refresh credentials for all stored accounts ([#107](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/107)) ([7b9a386](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/7b9a386409c083e5098116ed3059328265c074e0))

## [1.9.5](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.9.4...v1.9.5) (2026-09-27)


### Bug Fixes

* **remote:** prefer workspace host for Codex models ([#102](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/102)) ([4c10840](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/4c10840bb7223ae86eecca44b8141ba93ecdd684))
* safely deserialize tool call input (CWE-502) ([#104](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/104)) ([e9b3e5f](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/e9b3e5fb7e510d10a94d960ba0f9eb199f952049))

## [1.9.4](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.9.3...v1.9.4) (2026-09-23)


### Bug Fixes

* **models:** discover new Codex models automatically ([#99](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/99)) ([26ac812](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/26ac81248ef035163e37b7bebf9d810e23dd8879))
* **release:** validate single-commit squash titles ([#100](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/100)) ([606509b](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/606509bc3d60fa4229b88184edf972fe24978f41))

## [1.9.3](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.9.2...v1.9.3) (2026-09-20)


### Bug Fixes

* **http:** Fix HTTP continuation recovery for unsupported previous_response_id ([#96](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/96)) ([6d83780](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/6d83780c687e65f90467a3bf7bc92f908bafa975))

## [1.9.2](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.9.1...v1.9.2) (2026-09-16)


### Bug Fixes

* **web-search:** make #webSearch usable by any tool-capable model ([#92](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/92)) ([3bca92e](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/3bca92e22eee0deef49678c308cd35fa038d1bea))

## [1.9.1](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.9.0...v1.9.1) (2026-09-15)


### Bug Fixes

* **multi-account:** multi-account Codex identity storage ([#93](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/93)) ([38d63f1](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/38d63f1cff2c99f5eb75e3ffbffc8b9e36460235))

## [1.9.0](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.8.1...v1.9.0) (2026-09-08)


### Features

* **protocol:** add configurable Codex request identity profiles ([#90](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/90)) ([f08feaf](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/f08feaf5ab238d3e031e1fbf7e1dbc82f9f68562))


### Bug Fixes

* harden Responses retries and WebSocket continuations ([#89](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/89)) ([a35090f](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/a35090ff27aba39ab4cdb9720635cbad70c90ca8))

## [1.8.1](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.8.0...v1.8.1) (2026-08-30)


### Bug Fixes

* **streaming:** retry streamed rate-limit failures ([#83](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/83)) ([1d1e569](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/1d1e56939f749086ffef1b66001227b2a5fa66a2))

## [1.8.0](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.7.2...v1.8.0) (2026-08-29)


### Features

* add hosted Codex web search tool ([#85](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/85)) ([bf4c690](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/bf4c690c2a8c667afc96cea8b9af6c5b1c3fbb7a))

## [1.7.2](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.7.1...v1.7.2) (2026-08-27)


### Bug Fixes

* **streaming:** smooth Chat playback and stabilize continuation reuse ([#81](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/81)) ([df05c3f](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/df05c3f17a2ad98a798cfa3bf49f26eb03e05160))

## [1.7.1](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.7.0...v1.7.1) (2026-08-21)


### Bug Fixes

* harden Native Tool Search regressions ([#68](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/68)) ([949ea48](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/949ea48e285504c285a2cb6a7ade3c73943fbba7))
* recover invalid previous response IDs ([#79](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/79)) ([89d3c1b](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/89d3c1bca1ee85be52aa82428fa19eb56705357a))

## [1.7.0](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.6.0...v1.7.0) (2026-08-21)


### Features

* add multi-account support for Codex accounts ([#74](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/74)) ([3135c73](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/3135c73a80a0ea0f1603dbdf2634dd044132b98b))
* support Agent Host continuation markers ([#77](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/77)) ([b11f536](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/b11f53674d63fff05802b47f041cc8e9710aab67))


### Bug Fixes

* honor context size model options ([#76](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/76)) ([fad60c3](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/fad60c37814ee30e842ce58739bf7b34fa7cff9f))
* refresh vulnerable development dependencies ([#75](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/75)) ([4a81e1d](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/4a81e1db1f19a449e79fb2f752e6d05c368dc40f))

## [1.6.0](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.5.1...v1.6.0) (2026-08-18)


### Features

* add native long context size picker ([#71](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/71)) ([511db0b](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/511db0b86d0f85ca7871e7c52b2b13635580dc4b))

## [1.5.1](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.5.0...v1.5.1) (2026-08-15)


### Bug Fixes

* recover unanswered tool call continuations ([#60](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/60)) ([ca1bcc1](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/ca1bcc1c592813e2a56c2be61072e7d9379e182d))
* report nested connection causes ([#67](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/67)) ([da663c1](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/da663c1e7536c7a854aea59e952abb62b23b58e9))
* update undici security patches ([#65](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/65)) ([8c2054b](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/8c2054b227fad79676cbadfcbc517d9039dd2a58))

## [1.5.0](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.4.3...v1.5.0) (2026-08-11)


### Features

* Add native OpenAI Tool Search for VS Code Agent tools ([#38](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/38)) ([8bc211a](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/8bc211ab7717a330946d61422ce6f9d9c3dbbd23))

## [1.4.3](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.4.2...v1.4.3) (2026-08-10)


### Bug Fixes

* route HTTP requests through configured proxy ([#62](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/62)) ([9ac62a8](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/9ac62a8dc84e66f9743a7b946a6923319008d3b4))

## [1.4.2](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.4.1...v1.4.2) (2026-08-04)


### Bug Fixes

* improve extension logging diagnostics ([#59](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/59)) ([7722eeb](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/7722eeb85dc2857366f28faa8b4d6acf0371a8e6))

## [1.4.1](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.4.0...v1.4.1) (2026-08-01)


### Bug Fixes

* improve Codex reasoning thinking presentation ([#56](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/56)) ([abb6ca2](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/abb6ca235d402c0f27377d5f62faa89c441f67ec))

## [1.4.0](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.3.3...v1.4.0) (2026-07-27)


### Features

* **auth:** add native ChatGPT OAuth sign-in ([#52](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/52)) ([ce83ec2](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/ce83ec2dc23dc0d7bc7c433f02a7081df755a863))

## [1.3.3](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.3.2...v1.3.3) (2026-07-26)


### Bug Fixes

* **models:** support catalog reasoning efforts ([f209b9d](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/f209b9d3e9afd3483050a52fc49e4232e63dd980))

## [1.3.2](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.3.1...v1.3.2) (2026-07-25)


### Bug Fixes

* isolate WebSocket custom headers ([cf543eb](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/cf543eb1c87fa1a852b8885250ed54e03179e375))

## [1.3.1](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.3.0...v1.3.1) (2026-07-22)


### Bug Fixes

* enforce model discovery policy ([#31](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/31)) ([a4e4cbe](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/a4e4cbeb35774bccbc836bbefe66ae8a6c27b086))
* keep exhausted credit budgets visible ([#35](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/35)) ([556af22](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/556af22a52b273a3dbf8f9a8d107130038762e5b))

## [1.3.0](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.2.1...v1.3.0) (2026-07-22)


### Features

* add selectable context window profiles ([#23](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/23)) ([06db8ad](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/06db8adb3c4852c5d130fd43cca7ec5a2d8980c9)), closes [#21](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/21)

## [1.2.1](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.2.0...v1.2.1) (2026-07-20)


### Bug Fixes

* classify wrapped continuation misses ([80da656](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/80da656fc4fcd1769e9c8aab11cefd11005bca29))
* invalidate stale continuation branches ([f45a755](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/f45a755f9a84fca70172ea311814ae63d8c7e23d))
* match IPv6 no_proxy hosts ([#26](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/26)) ([47f7856](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/47f78567b5dae52259aa9d45640ad15affd8aeda))
* recover wrapped continuation misses ([ed38c37](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/ed38c37363bb37cd15f2e0ef42431987e995c103))

## [1.2.0](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.1.2...v1.2.0) (2026-07-19)

### Codex protocol compatibility

* Align the ChatGPT Codex transport with the current Codex CLI request protocol while preserving the VS Code `LanguageModelChatProvider` contract and the official OpenAI Node SDK as the primary client ([#10](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/10)).
* Add installation, window, session, thread, parent-thread, and turn identity lifecycles together with stable per-thread `prompt_cache_key`, canonical `client_metadata`, truthful extension origin/version metadata, and dynamic request identifiers ([#10](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/10)).
* Capture and reuse supported server routing and response metadata, including Codex Turn State, request IDs, resolved models, and model-catalog ETags ([#10](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/10)).
* Restrict Codex-specific compatibility behavior to ChatGPT Codex access-token credentials on the canonical backend, leaving API-key and third-party Responses-compatible endpoints on the standard SDK path ([#10](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/10)).

### HTTP, WebSocket, and continuation lifecycle

* Unify HTTP and WebSocket request construction so tools, reasoning, text configuration, service tier, identity metadata, and continuation state use the same validated request semantics ([#10](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/10)).
* Add managed SDK `ResponsesWS` sessions with connection pooling, serialized streams, upgrade-header capture, idle preconnection, bounded optional prewarm, cancellation, reconnect, and credential/config invalidation ([#10](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/10)).
* Add per-session HTTP fallback, bounded connection-limit recovery, and strict continuation fingerprints so incompatible requests safely use full replay instead of reusing stale state ([#10](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/10)).
* Retain raw Responses output items required for `store: false` recovery and prevent continuation failures from duplicating visible model or tool output in VS Code Chat ([#10](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/10)).
* Preserve full replay for tool-result turns when the ChatGPT Codex backend rejects standalone `function_call_output` continuation ([#10](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/10)).

### Performance and model discovery

* Add bounded stale-while-revalidate model discovery caching, direct parsing of trusted selected `codex::` model IDs, and targeted invalidation when the backend rejects a stale model ([#10](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/10)).
* Cache immutable tool schemas with signature validation so stable definitions avoid repeated conversion while in-place schema changes are detected correctly ([#10](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/10)).
* Add SDK custom-fetch timing and thresholded Zstandard request compression with a safe uncompressed retry; speculative prewarm and compression remain conservative in `auto` mode by default ([#10](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/10)).

### Diagnostics, privacy, and validation

* Add structured latency measurements across provider setup, model resolution, request construction, connection establishment, first reasoning/text/tool output, continuation dispatch, and completion ([#10](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/10)).
* Separate extension transport latency from the VS Code Chat tool-execution loop and keep logs limited to redacted timings, counts, enums, sizes, and hashes rather than prompts, credentials, reasoning, tool data, or Turn State values ([#10](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/10)).
* Expand protocol, identity, request-builder, HTTP, WebSocket, cancellation, fallback, compression, model-cache, tool-loop, and extension-host smoke coverage, with architecture and live-backend findings documented under `docs/` ([#10](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/10)).

## [1.1.2](https://github.com/GaussianGuaicai/Codex-For-Copilot/compare/v1.1.1...v1.1.2) (2026-07-17)

### Model metadata and compatibility

* Surface the known 372K raw context ceiling for exact GPT-5.6 Sol, Terra, and Luna models when using Codex access-token credentials on the canonical ChatGPT Codex backend, while keeping the authenticated remote `context_window` authoritative for VS Code input limits ([#15](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/15)).
* Isolate discovered-model caches by credential kind and add regression coverage for account-specific context rollbacks, custom backends, API-key credentials, unrelated model names, and future remote context increases ([#15](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/15)).

### Remote development

* Run Codex For Copilot in the local VS Code UI extension host for Remote-SSH workspaces so it can use credentials stored on the local computer and avoid requiring a second remote installation ([#17](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/17)).

### CI and release automation

* Add pull-request CI for changed-file whitespace, TypeScript checks, extension compilation, and smoke tests with read-only permissions and superseded-run cancellation ([#16](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/16)).
* Adopt Release Please for semantic versioning, generated release pull requests, changelog updates, version tags, and GitHub Releases ([#18](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/18)).
* Replace long-lived Marketplace PAT publishing with GitHub OIDC and Microsoft Entra ID workload identity federation using `vsce --azure-credential` ([#18](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/18)).
* Add a Marketplace identity verification workflow, protected `marketplace` environment, exact-tag rebuilds, safe historical retries, VSIX asset uploads, and draft GitHub Releases that become public only after Marketplace publishing succeeds ([#18](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/18)).

### Bug fixes

* Allow Marketplace publishing identities to use tenant-scoped Entra login without Azure subscription access or Azure RBAC assignments ([#20](https://github.com/GaussianGuaicai/Codex-For-Copilot/pull/20)).
* Preserve the current GitHub Latest Release when manually retrying an older historical tag ([fc08b1f](https://github.com/GaussianGuaicai/Codex-For-Copilot/commit/fc08b1ff7957a1c8eafe8b304a3e5260afd8f679)).

## 1.1.1 (2026-07-14)

This version is the baseline for automated release management. Earlier releases were managed manually.
