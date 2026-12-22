<div align="center">
  <img src="assets/codex-for-copilot.png" alt="Codex For Copilot logo" width="128" height="128">

  <h1>Codex For Copilot</h1>

  <p><strong>Use your Codex models directly inside VS Code Chat and Agent mode.</strong></p>

  <p>
    <a href="https://marketplace.visualstudio.com/items?itemName=Gaussian.gaussian-codex-for-copilot">
      <img src="https://img.shields.io/badge/Install_from-VS_Code_Marketplace-007ACC?style=for-the-badge&logo=visualstudiocode&logoColor=white" alt="Install from VS Code Marketplace">
    </a>
  </p>
</div>

Codex For Copilot is a lightweight VS Code Language Model Provider that connects VS Code Chat to the ChatGPT Codex Responses backend. Select **Codex** from the model picker and keep the native VS Code experience for chat, tools, confirmations, workspace trust, and extensions.

<p align="center">
  <img src="assets/showcase.gif" alt="Codex For Copilot running in VS Code" width="420">
</p>

## Highlights

- **Native VS Code integration** — works in Chat and Agent mode through the standard model picker.
- **Automatic model discovery** — exposes available upstream Codex models with configurable fallbacks.
- **Fast streaming transport** — supports reusable WebSocket sessions with HTTP fallback.
- **Overload recovery** — retries the known temporary server-overload response twice with a short backoff before any visible response or tool call; otherwise the error remains available for manual retry.
- **VS Code tool support** — forwards built-in, extension, and MCP tool calls through the Responses API.
- **Hosted Web Search** — optionally gives Codex live web access through OpenAI's native Responses tool, with clickable sources. The `#webSearch` tool works only with Codex models.
- **Optional Native Tool Search** — lets compatible Codex models search selected Agent tools on demand when you explicitly enable it.
- **Conversation continuity** — reuses compatible response branches for efficient follow-up turns.
- **Usage visibility** — shows available account limits or Credits in the status bar when supplied by the backend.

## Get started

### 1. Install

Install the extension from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=Gaussian.gaussian-codex-for-copilot).

In VS Code's Welcome page, open **Get Started with Codex for Copilot** for an interactive setup guide.

### 2. Add credentials

Open the Command Palette and choose one of the following:

- **`Codex for Copilot: Sign in with ChatGPT`** for the normal browser-based login flow.
- **`Codex for Copilot: Sign in with Device Code`** when a loopback browser callback is unavailable.
- **`Codex: Set API Key`** to store an API key in VS Code SecretStorage.

The extension stores signed-in ChatGPT credentials in VS Code SecretStorage and refreshes them automatically, including refresh-token rotation. On activation and every five minutes while VS Code is running, it checks all stored accounts (including inactive ones) and refreshes only those due.

The extension does not use the ChatGPT tokens the Codex CLI keeps in `~/.codex/auth.json`. It only reads an `OPENAI_API_KEY` from that file, as an API key. Earlier versions could import that file; accounts imported that way are removed on update, without signing the Codex CLI out, and you are asked to sign in with ChatGPT instead.

ChatGPT sign-in uses your own ChatGPT account; see [Your account and OpenAI's terms](#your-account-and-openais-terms).

### 3. Select Codex

Open VS Code Chat, choose **Codex** from the model picker, and start chatting or using Agent mode.

The global `codexModelProvider.contextWindowMode` setting defaults to **auto**, exposing the regular Chat Context Size picker when multiple sizes are available. The Agents window cannot currently display that picker and advertises the larger budget in auto mode. Alternatively, **standard** or **long** selects a single context size for both windows and hides the picker; long uses the catalog maximum when available, otherwise the standard window.

The optional `codexModelProvider.effectiveContextWindowPercent` setting overrides the effective input budget percentage globally (1–100, including decimals). When unset, the extension uses each model's catalog percentage, or 95% if unavailable. For example, a 500K raw window at 95% gives a 475K input budget. Changing these settings does not raise the backend's actual limit; a higher percentage leaves less room for output and counting inaccuracies. Agents may display a total that includes an output allowance. After changing settings, reselect the model or start a new session if an existing session retains old metadata.

To give a request live web access, enable **Web Search** in the Chat tools picker or reference `#webSearch` in the prompt. With a Codex model the Codex backend executes the search directly through OpenAI's hosted `web_search` tool. Models from other providers, and other extensions invoking the tool, get an error and no search runs, so your ChatGPT plan is never spent outside Codex models.

Web Search settings under **Settings → Extensions → Codex** let you choose live or cached access, search context size, and an optional domain allowlist. You can also choose whether Chat shows compact statuses, search/open/find actions, or actions with clickable source pages.

### Standalone Agents window

The standalone Agents window manages extension availability separately from editor windows. If Codex models are missing, add the following entry to your **user** `settings.json`, preserving any existing entries in `extensions.supportAgentsWindow`:

```jsonc
"extensions.supportAgentsWindow": {
  "Gaussian.gaussian-codex-for-copilot": true
}
```

Reload the Agents window after changing the setting. Select the Copilot harness and, if models are still missing, check that the VS Code `chat.agentHost.byokModels.enabled` setting is enabled. Agents window support and the BYOK bridge depend on your VS Code version and experimental settings; the extension's compatibility declaration may not enable it automatically.

## Tool discovery

The extension uses **VS Code Virtual Tool Groups by default**. VS Code organizes selected Agent tools into groups and reveals a group when the model needs it.

**Native Tool Search is optional.** When enabled, it temporarily disables VS Code Virtual Tool Groups and instead lets the Codex backend search the selected tool catalog and load matching tools on demand. Both methods solve the same problem—avoiding loading every tool into the model at once—but VS Code performs the grouping in the default mode, while Codex performs the search in Native Tool Search mode.

Use **`Codex: Enable Native Tool Search`** to opt in. The extension saves the previous VS Code grouping setting. Use **`Codex: Use VS Code Virtual Tool Groups`** to disable Native Tool Search and restore that setting. Tool execution, confirmation, workspace trust, and permissions remain handled by VS Code in both modes.

Hosted Web Search is independent from Native Tool Search. It remains available when Native Tool Search is disabled and is only combined with selected client tools in the final Responses API `tools` array.

## Requirements

- VS Code 1.104.0 or newer.
- A ChatGPT sign-in or an API key.

## Common commands

- `Codex: Manage`
- `Codex: Open Settings`
- `Codex: Open Logs`
- `Codex: Refresh Account Limits`
- `Codex: Enable Native Tool Search`
- `Codex: Use VS Code Virtual Tool Groups`
- `Codex: Show Native Tool Search Status`
- `Codex for Copilot: Sign in with ChatGPT`
- `Codex for Copilot: Add Codex Account`
- `Codex for Copilot: Switch Codex Account`
- `Codex for Copilot: Remove Codex Account`
- `Codex for Copilot: Sign in with Device Code`
- `Codex for Copilot: Show Auth Status`
- `Codex for Copilot: Sign Out (All Accounts)`

## Diagnostics and privacy

Use **Codex: Open Logs** to view the extension's structured VS Code log channel. Each model request, authentication flow, model discovery operation, and account-limit refresh receives an `operationId`; search for that value to follow one operation through retries, WebSocket fallback, and completion.

The channel follows VS Code's native log level. Use **Developer: Set Log Level...** and select the Codex channel to enable Debug or Trace detail when investigating a problem.

Logs never include prompt or instruction text, reasoning, tool arguments/results, credentials, cookies, or Turn State. They retain only safe counts, sizes, hashes, identifiers hashed for correlation, transport decisions, and redacted error metadata.

### Your data

The extension has no telemetry. It sends data only to OpenAI, or, with an API key, to the backend URL you configure. If you set a proxy (`http.proxy` or `HTTPS_PROXY`), requests go through it.

Kept in VS Code's storage (not in your workspace):

- Your ChatGPT sign-in tokens, in VS Code SecretStorage. The ID token among them includes your email address, ChatGPT user ID, account ID, and plan. The email names the account in VS Code (Accounts menu, account pickers, and the optional status-bar label); extensions you allow to use this sign-in see that name, never the tokens. The IDs tell accounts apart.
- An API key saved with **Codex: Set API Key**, in SecretStorage. An `OPENAI_API_KEY` in `~/.codex/auth.json` stays in that file.
- A random installation ID, in the extension's global state.

**Codex for Copilot: Remove Codex Account** or **Codex for Copilot: Sign Out (All Accounts)** deletes the stored tokens and asks OpenAI to revoke them. **Codex: Clear API Key** deletes a saved key.

Sent with each request:

- Everything VS Code Chat passes to the model: your messages, instructions, attachments, tool definitions, and tool results, which can include file contents and command output.
- The extension's name and version, your OS, CPU architecture, and VS Code and Node.js versions.
- With ChatGPT sign-in: your ChatGPT account ID, the installation ID, random IDs for the window, conversation, and turn, the turn's start time, and the names of the tools offered.

The extension also contacts OpenAI to sign in, refresh, and revoke tokens, to list models, and to fetch usage limits for each signed-in account. With an API key, it may send text to the backend's token-counting endpoint.

Requests set `store: false`, so OpenAI does not keep responses for later retrieval; OpenAI may still retain data as its policies describe. See [OpenAI's Privacy Policy](https://openai.com/policies/privacy-policy/) and your ChatGPT data controls, or your workspace's settings on Business and Enterprise plans. With an API key, OpenAI's API data usage policies apply instead.

## Configuration

Most users can keep the defaults. Advanced settings are available under **Settings → Extensions → Codex**, including:

- credential source
- backend URL
- model catalog `client_version` override (defaults to `999.0.0` for discovery only; does not change Codex protocol headers)
- HTTP or WebSocket transport
- fallback model and model visibility
- reasoning effort and service tier
- request compression and WebSocket prewarming
- Web Search access, context, domains, and status detail

Stateful continuation markers are disabled by default so callers can retain full
conversation history across extension-host restarts. The experimental setting
`codexModelProvider.experimentalStatefulMarkers` opts into delta-only caller
requests; those sessions may require a new chat after a restart or window change.
An existing marker-only session cannot be safely reconstructed if its local
snapshot is no longer available. Starting a new chat preserves the old chat for
reference. This setting does not change the backend `store: false` policy.

For custom Responses-compatible API endpoints such as CLIProxyAPI, you can opt in to
sending a stable per-thread prompt cache key with
`"codexModelProvider.enablePromptCacheKey": true`. It is disabled by default
because not every third-party endpoint accepts `prompt_cache_key`; the official
ChatGPT Codex compatibility profile continues to send its cache key normally.

For a proxy-required network, set VS Code's `http.proxy` setting or the Extension Host's `HTTPS_PROXY`/`HTTP_PROXY` environment variable. The provider applies that proxy consistently to model discovery, account usage, HTTP Responses requests, token counting, and WebSocket requests; `NO_PROXY` remains honored. Loopback addresses (`localhost`, `127.0.0.1`, `::1`) never go through the proxy.

Settings that decide where requests go, how the client identifies itself, or what requests send and cost (backend URL, credential source, `client_version`, protocol and request-identity profiles, header or metadata overrides, instructions, service tier, Web Search live access, allowed domains, and context size, hidden-model listing, model aliases, and the fallback model) are read only from your User settings. Workspace, folder, remote-machine, and Dev Container settings cannot change them, so an opened repository cannot redirect your requests, add to their instructions, switch them to another model, or make them use more of your plan. Remote windows use your local User settings.

ChatGPT credentials are only sent to `https://chatgpt.com`. If the backend URL points anywhere else, including `chat.openai.com` or a local relay on a loopback address, the extension withholds ChatGPT credentials and uses an API key saved with **Codex: Set API Key** instead.

## Develop locally

```bash
npm install
npm run compile
```

Press `F5` in VS Code to launch an Extension Development Host.

Useful checks:

```bash
npm run check
npm run test:smoke
npm run test:extension-host
npm run package:vsix
```

Release and Marketplace publishing details are documented in [docs/releasing.md](docs/releasing.md).

## Remote workspaces

In Remote-SSH, Dev Containers, WSL, and Codespaces, the extension prefers the remote workspace host to work around [issue #25](https://github.com/GaussianGuaicai/Codex-For-Copilot/issues/25). It runs locally in local workspaces. No settings change is needed.

VS Code SecretStorage credentials remain available. An `OPENAI_API_KEY` in `~/.codex/auth.json` is read on the host running the extension. Browser sign-in uses VS Code port forwarding when the extension runs remotely and offers Device Code sign-in if the required callback cannot be reached.

This preference remains remote after [VS Code fixes the routing bug](https://github.com/microsoft/vscode/issues/326554); it does not automatically switch back to the local host.

## Your account and OpenAI's terms

When you sign in with ChatGPT, requests use your own ChatGPT account and count toward its plan's usage limits or workspace Credits. With an API key, requests are billed to that key's OpenAI API account instead.

Your use remains subject to the [OpenAI terms and policies](https://openai.com/policies/) that apply to you, such as the [Terms of Use](https://openai.com/policies/row-terms-of-use/) ([EEA, Switzerland, and UK](https://openai.com/policies/terms-of-use/)) and the [Usage Policies](https://openai.com/policies/usage-policies/). OpenAI can restrict, suspend, or close accounts that breach them. Use only accounts that belong to you, don't share your credentials or act on behalf of other people, and don't switch between accounts to get around usage limits.

If you sign in with a ChatGPT Business, Enterprise, or Edu workspace, your organization's agreement with OpenAI, such as the [Services Agreement](https://openai.com/policies/services-agreement/), applies instead of the Terms of Use; the Usage Policies still apply. Under that agreement your organization is responsible for how its members use the workspace, each seat is for one person only, and usage limits must not be circumvented, so check with your workspace admin before using this extension with a work or school account.

## Trademarks

Codex For Copilot is an independent open-source project. It is not affiliated with, endorsed by, or sponsored by OpenAI, GitHub, or Microsoft. "OpenAI", "ChatGPT", and "Codex" are trademarks of OpenAI. "GitHub" and "GitHub Copilot" are trademarks of GitHub, Inc.

## License

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

Project material for which Gaussian holds the applicable copyright is licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE), a source-available license, not an OSI-approved open-source license.

Third-party contributions and upstream material remain under their applicable original licenses, including the [previous MIT license](LICENSE-MIT). This change does not revoke permissions already granted under MIT.
