import { loadBundled, assertEqual } from './testBundleHelper.mjs';

const loaded = await loadBundled('src/codexProtocol.ts');
const loadedIdentity = await loadBundled('src/codexRequestIdentity.ts');
try {
  const {
    CODEX_RESPONSES_WEBSOCKET_BETA,
    buildCodexProtocolSnapshot,
    buildCodexRequestHeaders,
    buildCodexWebSocketPreconnectHeaders,
    applyClientIdentityHeaders,
    createCodexTurnMetadata,
    getCodexCompatibilityProfile,
    stableSerializeCodexMetadata
  } = loaded.exports;
  const { resolveRequestIdentity, normalizeCustomRequestIdentity, isReservedClientName } = loadedIdentity.exports;
  const identity = {
    installationId: '11111111-1111-4111-8111-111111111111',
    sessionId: '22222222-2222-4222-8222-222222222222',
    threadId: '33333333-3333-4333-8333-333333333333',
    turnId: '44444444-4444-4444-8444-444444444444',
    windowId: '55555555-5555-4555-8555-555555555555'
  };
  const turnStartedAtUnixMs = 1_787_000_000_000;
  const extensionIdentity = { profile: 'extension', originator: 'codex-for-copilot', userAgent: 'codex-for-copilot/1.2.3 (test)', version: '1.2.3', agentName: 'codex-for-copilot', source: 'vscode-language-model-provider' };
  const metadata = stableSerializeCodexMetadata(createCodexTurnMetadata(identity, 'turn', turnStartedAtUnixMs, undefined, extensionIdentity));
  const headers = buildCodexRequestHeaders({
    credentialsHeaders: { 'ChatGPT-Account-ID': 'acct-test' },
    identity,
    turnMetadata: metadata,
    clientIdentity: extensionIdentity
  }, 'websocket');
  assertEqual(CODEX_RESPONSES_WEBSOCKET_BETA, 'responses_websockets=2026-02-06', 'beta baseline');
  assertEqual(headers['OpenAI-Beta'], CODEX_RESPONSES_WEBSOCKET_BETA, 'beta header');
  assertEqual(headers.originator, 'codex-for-copilot', 'truthful originator');
  assertEqual(headers['session-id'], identity.sessionId, 'session header');
  assertEqual(headers['x-codex-turn-state'], undefined, 'turn state omitted initially');
  assertEqual(metadata, stableSerializeCodexMetadata(createCodexTurnMetadata(identity, 'turn', turnStartedAtUnixMs)), 'stable metadata');
  const safeSnapshot = buildCodexProtocolSnapshot({
    identity,
    turnStartedAtUnixMs,
    clientIdentity: extensionIdentity,
    settings: {
      headerOverrides: { originator: 'custom-client', Authorization: 'must-not-win', 'x-extra': 'yes', 'x-codex-routing-hint': 'route-a' },
      clientMetadataOverrides: { custom_surface: 'vscode', thread_id: 'must-not-win' },
      turnMetadataOverrides: { custom_surface: 'vscode', thread_id: 'must-not-win' }
    }
  });
  const safeHeaders = buildCodexRequestHeaders({
    credentialsHeaders: { Authorization: 'Bearer real', 'ChatGPT-Account-ID': 'acct-test' },
    identity,
    turnMetadata: safeSnapshot.compatibilityTurnMetadata,
    snapshot: safeSnapshot,
    turnState: 'sticky-secret',
    clientIdentity: extensionIdentity
  }, 'http');
  assertEqual(safeHeaders.originator, 'custom-client', 'safe header override');
  assertEqual(safeHeaders['x-extra'], 'yes', 'extra header override');
  assertEqual(safeHeaders['x-codex-routing-hint'], 'route-a', 'routing hint override');
  assertEqual(safeHeaders.Authorization, 'Bearer real', 'credential override is protected');
  assertEqual(safeHeaders['x-codex-turn-state'], 'sticky-secret', 'Turn State override is protected');
  assertEqual(safeSnapshot.turnMetadata.thread_id, identity.threadId, 'reserved turn metadata is protected');
  assertEqual(safeSnapshot.clientMetadata.thread_id, identity.threadId, 'reserved client metadata is protected');
  assertEqual(safeSnapshot.turnMetadata.custom_surface, 'vscode', 'extra turn metadata is accepted');
  assertEqual(safeSnapshot.clientMetadata.custom_surface, 'vscode', 'extra client metadata is accepted');
  // The extension never declares itself as an OpenAI first-party client.
  assertEqual(resolveRequestIdentity({ profile: 'codexCliCompatible', extensionVersion: '1.2.3', extensionUserAgent: 'codex-for-copilot/1.2.3' }).originator, 'codex-for-copilot', 'an unknown profile resolves to the extension identity');
  for (const name of ['codex_cli_rs', 'codex_cli_rs/0.153.2 (Linux 6.8; x86_64) vscode/1.104.0', 'codex_vscode', 'Codex Desktop/1.0', 'codex', 'Codex-CLI/1', 'codex-cli', 'OpenAI-Agent/1', 'chatgpt', 'ChatGPT Desktop', 'my-proxy/1 codex_cli_rs/0.153.2 (Linux; x86_64)', '  Codex_CLI_RS/1']) {
    assertEqual(isReservedClientName(name), true, `${name} is a reserved client name`);
  }
  for (const name of ['codex-for-copilot', 'codex-for-copilot/1.2.3 (test)', 'third-party/4', 'my-gateway', 'local.codex-for-copilot Codex for Copilot', 'my-proxy/1 (compatible; codex_cli_rs)']) {
    assertEqual(isReservedClientName(name), false, `${name} is not a reserved client name`);
  }
  const impersonating = normalizeCustomRequestIdentity({ originator: 'codex_cli_rs', userAgent: 'codex_cli_rs/0.153.2 (Linux; x86_64) vscode', agentName: '/root', version: '0.153.2', source: 'gateway' });
  assertEqual(JSON.stringify(impersonating), JSON.stringify({ version: '0.153.2', source: 'gateway' }), 'custom identity drops OpenAI client declarations');
  const unsafeTurnMetadataSnapshot = buildCodexProtocolSnapshot({
    identity,
    clientIdentity: extensionIdentity,
    settings: { allowUnsafeProtocolOverrides: true, headerOverrides: { 'x-codex-turn-metadata': '{"agent_name":"protocol-test"}' } }
  });
  const unsafeTurnMetadataHeaders = buildCodexRequestHeaders({ credentialsHeaders: { Authorization: 'Bearer real' }, identity, snapshot: unsafeTurnMetadataSnapshot, turnMetadata: unsafeTurnMetadataSnapshot.compatibilityTurnMetadata, clientIdentity: extensionIdentity }, 'http');
  assertEqual(unsafeTurnMetadataHeaders['x-codex-turn-metadata'], '{"agent_name":"protocol-test"}', 'unsafe mode still replaces turn metadata with a non-reserved agent');
  for (const allowUnsafeProtocolOverrides of [false, true]) {
    const overrideSnapshot = buildCodexProtocolSnapshot({
      identity,
      clientIdentity: extensionIdentity,
      settings: {
        allowUnsafeProtocolOverrides,
        headerOverrides: {
          originator: 'codex_cli_rs',
          'User-Agent': 'my-proxy/1 codex_cli_rs/0.153.2 (Linux; x86_64) vscode',
          'x-codex-turn-metadata': '{"agent_name":"/root"}'
        },
        turnMetadataOverrides: { agent_name: '/root' },
        clientMetadataOverrides: { agent_name: 'codex_cli_rs', 'x-codex-turn-metadata': '{"agent_name":"/root"}' }
      }
    });
    const overrideHeaders = buildCodexRequestHeaders({ credentialsHeaders: { Authorization: 'Bearer real' }, identity, snapshot: overrideSnapshot, turnMetadata: overrideSnapshot.compatibilityTurnMetadata, clientIdentity: extensionIdentity }, 'http');
    const mode = allowUnsafeProtocolOverrides ? 'unsafe' : 'safe';
    assertEqual(overrideHeaders.originator, 'codex-for-copilot', `${mode} header overrides cannot claim the Codex CLI originator`);
    assertEqual(overrideHeaders['User-Agent'], extensionIdentity.userAgent, `${mode} header overrides cannot claim the Codex CLI User-Agent`);
    assertEqual(overrideSnapshot.turnMetadata.agent_name, 'codex-for-copilot', `${mode} turn metadata cannot claim a Codex agent path`);
    assertEqual(overrideSnapshot.clientMetadata.agent_name, undefined, `${mode} client metadata cannot claim a Codex agent name`);
    assertEqual(JSON.parse(overrideHeaders['x-codex-turn-metadata']).agent_name, 'codex-for-copilot', `${mode} turn-metadata header cannot claim a Codex agent path`);
    assertEqual(JSON.parse(overrideSnapshot.clientMetadata['x-codex-turn-metadata']).agent_name, 'codex-for-copilot', `${mode} client turn metadata cannot claim a Codex agent path`);
  }
  for (const profile of ['extension', 'neutral', 'custom']) {
    const clientIdentity = resolveRequestIdentity({ profile, extensionVersion: '1.2.3', extensionUserAgent: 'codex-for-copilot/1.2.3 (test)', custom: { originator: 'third-party', userAgent: 'third-party/4', version: '4', agentName: 'third-party', source: 'gateway' } });
    const snapshot = buildCodexProtocolSnapshot({ identity, turnStartedAtUnixMs, clientIdentity });
    const http = buildCodexRequestHeaders({ credentialsHeaders: { Authorization: 'Bearer real' }, identity, turnMetadata: snapshot.compatibilityTurnMetadata, snapshot, turnState: 'real-state', clientIdentity }, 'http');
    const websocket = buildCodexRequestHeaders({ credentialsHeaders: { Authorization: 'Bearer real' }, identity, turnMetadata: snapshot.compatibilityTurnMetadata, snapshot, turnState: 'real-state', clientIdentity }, 'websocket');
    const preconnect = buildCodexWebSocketPreconnectHeaders({ credentialsHeaders: { Authorization: 'Bearer real' }, clientIdentity });
    assertEqual(http.originator, websocket.originator, `${profile} transport originator parity`);
    assertEqual(http['User-Agent'], websocket['User-Agent'], `${profile} transport UA parity`);
    assertEqual(preconnect.originator, websocket.originator, `${profile} preconnect originator parity`);
    assertEqual(preconnect['User-Agent'], websocket['User-Agent'], `${profile} preconnect UA parity`);
    if (profile === 'neutral') {
      assertEqual(JSON.stringify({ http, metadata: snapshot.turnMetadata }).includes('codex-for-copilot'), false, 'neutral has no extension branding');
      assertEqual(http['session-id'], identity.sessionId, 'neutral retains protocol identity');
    }
  }
  for (const profile of ['extension', 'neutral', 'custom']) {
    const clientIdentity = resolveRequestIdentity({ profile, extensionVersion: '1.2.3', extensionUserAgent: 'codex-for-copilot/1.2.3', custom: { originator: 'custom-origin', userAgent: 'custom/1' } });
    const minimalHeaders = { Authorization: 'Bearer real' };
    applyClientIdentityHeaders(minimalHeaders, clientIdentity);
    assertEqual(minimalHeaders.originator, clientIdentity.originator, `minimal + ${profile} originator`);
    assertEqual(minimalHeaders['User-Agent'], clientIdentity.userAgent, `minimal + ${profile} User-Agent`);
    assertEqual(minimalHeaders['session-id'], undefined, `minimal + ${profile} omits protocol session`);
  }
  const malformed = normalizeCustomRequestIdentity({ originator: 'bad\r\nvalue', userAgent: '\u0000bad', source: 'ok', version: 'x'.repeat(129) });
  assertEqual(JSON.stringify(malformed), JSON.stringify({ source: 'ok' }), 'malformed custom identity is removed');
  const unsafeSnapshot = buildCodexProtocolSnapshot({ identity, clientIdentity: extensionIdentity, settings: { allowUnsafeProtocolOverrides: true, headerOverrides: { Authorization: 'fake', 'x-codex-turn-state': 'fake', 'OpenAI-Beta': 'fake', 'Sec-WebSocket-Key': 'fake', 'x-oai-attestation': 'fake' } } });
  const protectedHeaders = buildCodexRequestHeaders({ credentialsHeaders: { Authorization: 'Bearer real' }, identity, snapshot: unsafeSnapshot, turnMetadata: unsafeSnapshot.compatibilityTurnMetadata, turnState: 'real-state', clientIdentity: extensionIdentity }, 'websocket');
  assertEqual(protectedHeaders.Authorization, 'Bearer real', 'unsafe cannot replace credentials');
  assertEqual(protectedHeaders['x-codex-turn-state'], 'real-state', 'unsafe cannot replace Turn State');
  assertEqual(protectedHeaders['OpenAI-Beta'], CODEX_RESPONSES_WEBSOCKET_BETA, 'unsafe cannot replace WebSocket beta');
  assertEqual(protectedHeaders['Sec-WebSocket-Key'], undefined, 'unsafe cannot forge WebSocket security');
  assertEqual(protectedHeaders['x-oai-attestation'], undefined, 'unsafe cannot forge attestation');
  const toolSnapshot = buildCodexProtocolSnapshot({
    identity,
    turnStartedAtUnixMs,
    toolPlan: {
      mode: 'native-hosted',
      responseTools: [{
        type: 'function',
        name: 'open_file',
        description: 'Open',
        parameters: {}
      }, {
        type: 'namespace',
        name: 'workspace_tools',
        description: 'Workspace tools',
        tools: [{ type: 'function', name: 'read_file', description: 'Read', parameters: {}, defer_loading: true }]
      }, { type: 'tool_search' }]
    }
  });
  const fullToolMetadata = JSON.parse(toolSnapshot.clientMetadata['x-codex-turn-metadata']);
  const boundedToolMetadata = JSON.parse(toolSnapshot.compatibilityTurnMetadata);
  assertEqual(fullToolMetadata.tool_namespaces_info.workspace_tools.functions.read_file.deferred, true, 'tool namespace metadata');
  assertEqual(fullToolMetadata.tool_namespaces_info.functions.functions.open_file.direct, true, 'direct function metadata');
  assertEqual(fullToolMetadata.tool_namespaces_info.tool_search.functions.tool_search_tool.direct, true, 'Tool Search metadata');
  assertEqual('tool_namespaces_info' in boundedToolMetadata, false, 'compatibility header omits unbounded tool inventory');

  const responseTools = Array.from({ length: 128 }, (_, index) => ({
    type: 'function', name: `synthetic_workspace_integration_tool_${index}`, parameters: {}
  }));
  for (const turnMetadataOverrides of [{ custom_surface: 'vscode' }, { oversized: ['\u4e2d'.repeat(8096)] }]) {
    const snapshot = buildCodexProtocolSnapshot({
      identity, turnStartedAtUnixMs,
      toolPlan: { mode: 'native-hosted', responseTools },
      settings: { turnMetadataOverrides }
    });
    const wireMetadata = snapshot.clientMetadata['x-codex-turn-metadata'];
    assertEqual(Buffer.byteLength(wireMetadata) <= 8096, true, 'body metadata stays within its byte budget');
    assertEqual(Buffer.byteLength(snapshot.compatibilityTurnMetadata) <= 8096, true, 'header metadata stays within its byte budget');
    assertEqual(JSON.parse(wireMetadata).turn_id, identity.turnId, 'oversize fallback retains turn identity');
    assertEqual(JSON.parse(wireMetadata).custom_surface, turnMetadataOverrides.custom_surface, 'small overrides survive inventory removal');
    assertEqual(JSON.parse(wireMetadata).tool_namespaces_info, undefined, 'oversize inventory is omitted, not partially reported');
  }
  assertEqual(responseTools.length, 128, 'metadata limits do not remove actual tools');
  assertEqual(getCodexCompatibilityProfile('https://chatgpt.com/backend-api/codex/responses', { kind: 'codexAccessToken' }).enabled, true, 'Codex profile enabled');
  assertEqual(getCodexCompatibilityProfile('https://api.openai.com/v1', { kind: 'openaiApiKey' }).enabled, false, 'BYOK profile disabled');
  assertEqual(getCodexCompatibilityProfile('https://gateway.example/v1', { kind: 'openaiApiKey' }, 'custom').enabled, true, 'custom HTTPS profile enabled');
  assertEqual(getCodexCompatibilityProfile('https://chatgpt.com/backend-api/codex/responses', { kind: 'codexAccessToken' }, 'minimal').enabled, false, 'minimal profile disabled');
  console.log('Smoke test passed: Codex protocol constants, headers, gating, and metadata are stable.');
} finally {
  await loadedIdentity.dispose();
  await loaded.dispose();
}
