import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import { loadBundled, assertEqual } from './testBundleHelper.mjs';

const loaded = await loadBundled('src/responsesClient.ts', {
  LanguageModelChatToolMode: { Required: 2 }
});
const { streamResponseText, disposeReusableResponsesWebSockets } = loaded.exports;
const server = createServer();
const webSocketServer = new WebSocketServer({ noServer: true });
const frames = [];
let upgradeHeaders;
let nextErrorFrame;
let httpRequests = 0;
let advertisedLimit;

server.on('request', (_request, response) => {
  httpRequests += 1;
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  response.end('data: {"type":"response.completed","response":{"id":"resp_http","status":"completed"}}\n\n');
});

webSocketServer.on('headers', (headers) => {
  if (advertisedLimit !== undefined) {
    headers.push(`x-codex-websocket-max-message-bytes: ${advertisedLimit}`);
  }
  headers.push('x-codex-turn-state: opaque-sticky-state');
  headers.push('x-reasoning-included: true');
  headers.push('openai-model: gpt-handshake');
});
server.on('upgrade', (request, socket, head) => {
  upgradeHeaders = request.headers;
  webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
    webSocketServer.emit('connection', webSocket, request);
  });
});
webSocketServer.on('connection', (webSocket) => {
  webSocket.on('message', (data) => {
    const frame = JSON.parse(data.toString('utf8'));
    frames.push(frame);
    if (nextErrorFrame) {
      webSocket.send(JSON.stringify(nextErrorFrame));
      nextErrorFrame = undefined;
      return;
    }
    if (frame.generate === false) {
      webSocket.send(JSON.stringify({ type: 'response.created', response: { id: 'resp_warm', status: 'in_progress' } }));
      webSocket.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_warm', status: 'completed' } }));
      return;
    }
    webSocket.send(JSON.stringify({
      type: 'response.created',
      headers: { 'OpenAI-Model': 'gpt-top-level' },
      response: { id: 'resp_final', status: 'in_progress', headers: { 'OpenAI-Model': 'gpt-stream' } }
    }));
    webSocket.send(JSON.stringify({
      type: 'codex.response.metadata', headers: { 'X-Models-ETag': 'models-etag-test' }
    }));
    for (const limitName of ['primary', 'secondary']) {
      webSocket.send(JSON.stringify({ type: 'codex.rate_limits', limit_name: limitName, credits: { balance: 'not-authoritative' } }));
    }
    webSocket.send(JSON.stringify({
      type: 'response.reasoning_text.delta',
      item_id: 'rs_managed',
      output_index: 0,
      content_index: 0,
      delta: 'Planning',
      sequence_number: 1
    }));
    webSocket.send(JSON.stringify({ type: 'response.output_text.delta', delta: 'hello' }));
    webSocket.send(JSON.stringify({
      type: 'response.output_item.added',
      output_index: 1,
      sequence_number: 2,
      item: {
        id: 'fc_managed',
        type: 'function_call',
        call_id: 'call_managed',
        name: 'read_pull_request',
        arguments: ''
      }
    }));
    webSocket.send(JSON.stringify({
      type: 'response.function_call_arguments.done',
      item_id: 'fc_managed',
      output_index: 1,
      sequence_number: 3,
      name: '',
      arguments: '{"number":10}'
    }));
    webSocket.send(JSON.stringify({ type: 'response.output_text.delta', delta: ' after tool' }));
    webSocket.send(JSON.stringify({
      type: 'response.output_item.done',
      output_index: 1,
      sequence_number: 5,
      item: {
        id: 'fc_managed',
        type: 'function_call',
        call_id: 'call_managed',
        name: 'read_pull_request',
        arguments: '{"number":10}'
      }
    }));
    webSocket.send(JSON.stringify({
      type: 'response.output_item.done',
      item: { type: 'reasoning', id: 'reasoning_1', encrypted_content: 'not-logged' }
    }));
    webSocket.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_final', status: 'completed' } }));
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
try {
  const port = server.address().port;
  const text = [];
  const rawItems = [];
  const reasoningDeltas = [];
  const toolCalls = [];
  const presentation = [];
  const turnStates = [];
  const handshakeEvents = [];
  const rateLimitSignals = [];
  const transportMetrics = [];
  let responseCompleted = false;
  let preparedFormalRequestBeforeCompletion = false;
  await streamResponseText({
    baseURL: `http://127.0.0.1:${port}/backend-api/codex/responses`,
    apiKey: 'test-token',
    headers: { 'ChatGPT-Account-ID': 'acct-test' },
    transport: 'websocket',
    compatibilityProfile: { enabled: true, endpointKey: `http://127.0.0.1:${port}/backend-api/codex/responses` },
    authIdentity: 'codexAuth:acct-test',
    identity: {
      installationId: '11111111-1111-4111-8111-111111111111',
      sessionId: '22222222-2222-4222-8222-222222222222',
      threadId: '33333333-3333-4333-8333-333333333333',
      turnId: '44444444-4444-4444-8444-444444444444',
      windowId: '55555555-5555-4555-8555-555555555555'
    },
    extensionVersion: '1.2.3',
    userAgent: 'codex-for-copilot/1.2.3 (test)',
    websocketPrewarm: 'enabled',
    requestCompression: 'disabled',
    omitMaxOutputTokens: true,
    model: 'gpt-test',
    instructions: 'instructions',
    input: [{ type: 'message', role: 'user', content: 'hello' }],
    maxOutputTokens: 100,
    token: createCancellationToken(),
    onTextDelta: (delta) => {
      text.push(delta);
      presentation.push({ type: 'text', delta });
    },
    onReasoningDelta: (delta) => reasoningDeltas.push(delta),
    onToolCall: ({ callId, name, input }) => {
      toolCalls.push({ callId, name, input });
      presentation.push({ type: 'tool', callId });
    },
    onRawResponseItem: (item) => rawItems.push(item),
    onTurnState: (state) => turnStates.push(state),
    onWebSocketHandshake: (handshake) => handshakeEvents.push(handshake),
    onCodexRateLimits: (...args) => rateLimitSignals.push(args),
    onTransportMetrics: (metrics) => {
      transportMetrics.push(metrics);
      if (!responseCompleted
        && metrics.requestBodyBytes > 0
        && metrics.previousResponseIdUsed === true) {
        preparedFormalRequestBeforeCompletion = true;
      }
    },
    onResponseCompleted() {
      responseCompleted = true;
    }
  });

  assertEqual(upgradeHeaders['openai-beta'], 'responses_websockets=2026-02-06', 'upgrade beta');
  assertEqual(upgradeHeaders['session-id'], '22222222-2222-4222-8222-222222222222', 'upgrade session');
  assertEqual(frames.length, 2, 'prewarm and response frames');
  assertEqual(frames[0].generate, false, 'prewarm frame');
  assertEqual(frames[1].previous_response_id, 'resp_warm', 'formal request continues prewarm');
  assertEqual(frames[1].input.length, 0, 'formal request sends incremental empty input');
  assertEqual(frames[1].client_metadata['x-codex-turn-state'], 'opaque-sticky-state', 'turn state replayed in frame');
  assertEqual(text.join(''), 'hello after tool', 'visible output emitted once');
  assertEqual(JSON.stringify(presentation), JSON.stringify([
    { type: 'text', delta: 'hello' },
    { type: 'tool', callId: 'call_managed' },
    { type: 'text', delta: ' after tool' }
  ]), 'managed WebSocket reports a completed tool call before later text');
  assertEqual(JSON.stringify(toolCalls), JSON.stringify([{
    callId: 'call_managed',
    name: 'read_pull_request',
    input: { number: 10 }
  }]), 'managed WebSocket reports a function call once');
  assertEqual(JSON.stringify(reasoningDeltas), JSON.stringify([{
    source: 'reasoning-text',
    text: 'Planning',
    itemId: 'rs_managed',
    partIndex: 0,
    outputIndex: 0
  }]), 'managed WebSocket reasoning item identity');
  assertEqual(rawItems.length, 2, 'raw output items retained');
  assertEqual(turnStates[0], 'opaque-sticky-state', 'turn state captured');
  assertEqual(handshakeEvents[0].modelsEtag, undefined, 'upgrade does not invent an ETag');
  assertEqual(JSON.stringify(rateLimitSignals), '[[]]', 'deduplicate rate-limit hints and never forward event payload');
  assertEqual(transportMetrics.some((metrics) => metrics.serverModel === 'gpt-stream' && metrics.modelsEtagPresent), true,
    'stream ETag and effective model are captured, preferring nested over top-level model headers');
  assertEqual(preparedFormalRequestBeforeCompletion, true, 'formal request bytes emitted before completion');
  const formalRequestMetrics = transportMetrics.find((metrics) => metrics.previousResponseIdUsed === true
    && typeof metrics.websocketSerializeMs === 'number');
  assertEqual(typeof formalRequestMetrics?.websocketSerializeMs, 'number', 'WebSocket serialization timing is reported');
  assertEqual(
    formalRequestMetrics?.requestBodyBytes,
    Buffer.byteLength(JSON.stringify(frames[1])),
    'reported WebSocket bytes match the raw response.create frame'
  );

  await streamResponseText({
    baseURL: `http://127.0.0.1:${port}/backend-api/codex/responses`,
    apiKey: 'test-token',
    headers: { 'ChatGPT-Account-ID': 'acct-test' },
    transport: 'websocket',
    compatibilityProfile: { enabled: true, endpointKey: `http://127.0.0.1:${port}/backend-api/codex/responses` },
    authIdentity: 'codexAuth:acct-test',
    identity: {
      installationId: '11111111-1111-4111-8111-111111111111',
      sessionId: '22222222-2222-4222-8222-222222222222',
      threadId: '33333333-3333-4333-8333-333333333333',
      turnId: '44444444-4444-4444-8444-444444444445',
      windowId: '55555555-5555-4555-8555-555555555555'
    },
    extensionVersion: '1.2.3',
    userAgent: 'codex-for-copilot/1.2.3 (test)',
    websocketPrewarm: 'disabled',
    requestCompression: 'disabled',
    omitMaxOutputTokens: true,
    model: 'gpt-test',
    instructions: 'instructions',
    input: [
      { type: 'message', role: 'user', content: 'hello' },
      { type: 'function_call', call_id: 'call_1', name: 'read_file', arguments: '{"filePath":"src/provider.ts"}' },
      { type: 'function_call_output', call_id: 'call_1', output: 'file contents' }
    ],
    maxOutputTokens: 100,
    token: createCancellationToken(),
    onTextDelta() {}
  });

  assertEqual(frames[2].previous_response_id, undefined, 'full tool replay omits previous response id');
  assertEqual(frames[2].input.length, 3, 'full tool replay retains matching function call');

  const toolOutputContinuationMetrics = [];
  await streamResponseText({
    baseURL: `http://127.0.0.1:${port}/backend-api/codex/responses`,
    apiKey: 'test-token',
    headers: { 'ChatGPT-Account-ID': 'acct-test' },
    transport: 'websocket',
    compatibilityProfile: { enabled: true, endpointKey: `http://127.0.0.1:${port}/backend-api/codex/responses` },
    authIdentity: 'codexAuth:acct-test',
    identity: {
      installationId: '11111111-1111-4111-8111-111111111111',
      sessionId: '22222222-2222-4222-8222-222222222222',
      threadId: '33333333-3333-4333-8333-333333333333',
      turnId: '44444444-4444-4444-8444-444444444445',
      windowId: '55555555-5555-4555-9555-555555555555'
    },
    extensionVersion: '1.2.3',
    userAgent: 'codex-for-copilot/1.2.3 (test)',
    websocketPrewarm: 'disabled',
    requestCompression: 'disabled',
    previousResponseId: 'resp_final',
    allowToolOutputContinuation: true,
    omitMaxOutputTokens: true,
    model: 'gpt-test',
    instructions: 'instructions',
    input: [{ type: 'function_call_output', call_id: 'call_managed', output: 'tool result' }],
    maxOutputTokens: 100,
    token: createCancellationToken(),
    onTextDelta() {},
    onTransportMetrics: (metrics) => toolOutputContinuationMetrics.push(metrics)
  });

  assertEqual(frames[3].previous_response_id, 'resp_final', 'tool-output continuation preserves previous response id');
  assertEqual(frames[3].input.length, 1, 'tool-output continuation sends only the appended result');
  assertEqual(frames[3].input[0].type, 'function_call_output', 'tool-output continuation preserves result type');
  assertEqual(
    toolOutputContinuationMetrics.some((metrics) => (
      metrics.previousResponseIdUsed === true && metrics.incrementalInputCount === 1
    )),
    true,
    'tool-output continuation reports previous response use'
  );

  const branchContinuationMetrics = [];
  const branchRequest = {
    baseURL: `http://127.0.0.1:${port}/backend-api/codex/responses`,
    apiKey: 'test-token',
    headers: { 'ChatGPT-Account-ID': 'acct-test' },
    transport: 'websocket',
    compatibilityProfile: { enabled: true, endpointKey: `http://127.0.0.1:${port}/backend-api/codex/responses` },
    authIdentity: 'codexAuth:acct-test',
    identity: {
      installationId: '11111111-1111-4111-8111-111111111111',
      sessionId: '22222222-2222-4222-8222-222222222222',
      threadId: '33333333-3333-4333-8333-333333333333',
      turnId: '44444444-4444-4444-8444-444444444446',
      windowId: '55555555-5555-8555-9555-555555555555'
    },
    extensionVersion: '1.2.3',
    userAgent: 'codex-for-copilot/1.2.3 (test)',
    websocketPrewarm: 'disabled',
    requestCompression: 'disabled',
    previousResponseId: 'resp_final',
    omitMaxOutputTokens: true,
    model: 'gpt-test',
    instructions: 'instructions',
    input: [{ type: 'message', role: 'user', content: 'Continue this branch.' }],
    maxOutputTokens: 100,
    token: createCancellationToken(),
    onTextDelta() {},
    onTransportMetrics: (metrics) => branchContinuationMetrics.push(metrics)
  };
  await streamResponseText(branchRequest);

  assertEqual(frames[4].previous_response_id, 'resp_final', 'projected branch continuation preserves previous response id');
  assertEqual(frames[4].input.length, 1, 'projected branch continuation keeps only appended input');
  assertEqual(
    branchContinuationMetrics.some((metrics) => (
      metrics.previousResponseIdUsed === true && metrics.incrementalInputCount === 1
    )),
    true,
    'projected branch continuation reports previous response use'
  );
  const idleSocket = [...webSocketServer.clients][0];
  const idleClosed = new Promise((resolve) => idleSocket.once('close', resolve));
  idleSocket.send(JSON.stringify({ type: 'error', error: { code: 'connection_limit', message: 'Responses websocket connection limit reached (60 minutes).' } }));
  await idleClosed;
  const reconnectEvents = [];
  await streamResponseText({ ...branchRequest, onWebSocketSession: (event) => reconnectEvents.push(event) });
  assertEqual(reconnectEvents[0]?.reused, false, 'idle error forces a new connection');

  const beforeLimit = frames.length;
  nextErrorFrame = {
    type: 'error', status: 400,
    error: { code: 'websocket_connection_limit_reached', message: 'Please retry shortly.' }
  };
  await streamResponseText({ ...branchRequest, previousResponseId: undefined, transport: 'auto' });
  assertEqual(frames.length - beforeLimit, 2, 'connection lifetime code triggers one WebSocket retry');

  const beforeLongDelay = frames.length;
  nextErrorFrame = {
    type: 'error', status: 400,
    error: { code: 'websocket_connection_limit_reached', headers: { 'Retry-After': '60' } },
    headers: { 'retry-after': '0' }
  };
  await assert.rejects(
    streamResponseText({ ...branchRequest, previousResponseId: undefined, transport: 'auto' }),
    /WebSocket connection limit reached/
  );
  assertEqual(frames.length - beforeLongDelay, 1, 'long nested retry delay suppresses reconnection');

  const beforeRateLimit = frames.length;
  nextErrorFrame = {
    type: 'error', status_code: 429,
    error: { message: 'Please retry shortly.', headers: { 'Retry-After': '0' } }
  };
  await streamResponseText({ ...branchRequest, previousResponseId: undefined, transport: 'auto' });
  assertEqual(frames.length - beforeRateLimit, 2, 'status_code alias is handled as rate limiting');

  nextErrorFrame = {
    type: 'error', status: 400,
    error: { code: 'invalid_request_error', message: 'This tool is invalid for this WebSocket request.' }
  };
  await assert.rejects(
    streamResponseText({ ...branchRequest, previousResponseId: undefined, transport: 'auto' }),
    { message: 'This tool is invalid for this WebSocket request.' }
  );
  assertEqual(httpRequests, 0, 'structured errors never fall back to HTTP');
  advertisedLimit = 2048;
  const beforeOversize = frames.length;
  await assert.rejects(streamResponseText({
    ...branchRequest, previousResponseId: undefined, transport: 'auto',
    input: [{ type: 'message', role: 'user', content: '\u4e2d'.repeat(500) }]
  }), /request is \d+ bytes, exceeding the server limit of 2048 bytes/);
  assertEqual(frames.length, beforeOversize, 'oversize first frame is never sent');
  assertEqual(httpRequests, 0, 'oversize frame does not change fallback policy');
  await streamResponseText({ ...branchRequest, previousResponseId: undefined, transport: 'auto' });
  assertEqual(frames.length, beforeOversize + 1, 'a request within the advertised limit still sends');

  for (const reason of ['interrupted', 'content_filter']) {
    const beforeIncomplete = frames.length;
    const failures = [];
    let completed = 0;
    nextErrorFrame = {
      type: 'response.incomplete', response: {
        id: 'resp_partial', status: 'incomplete', incomplete_details: { reason },
        usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 }
      }
    };
    await assert.rejects(streamResponseText({
      ...branchRequest, transport: 'auto',
      onResponseCompleted: () => { completed += 1; },
      onResponseFailed: (message) => failures.push(message)
    }), (error) => error.name === 'ResponsesIncompleteError' && error.reason === reason
      && error.responseId === 'resp_partial' && error.usage?.total_tokens === 12);
    assertEqual(frames.length, beforeIncomplete + 1, 'incomplete response is not retried');
    assertEqual(failures.length, 1, 'incomplete response reports failure once');
    assertEqual(completed, 0, 'incomplete response cannot complete the turn');
  }
  assertEqual(httpRequests, 0, 'incomplete WebSocket responses do not fall back');
  console.log('Smoke test passed: managed WebSocket handshake, prewarm, continuation, Turn State, and raw items are correct.');
} finally {
  disposeReusableResponsesWebSockets();
  webSocketServer.close();
  server.close();
  await loaded.dispose();
}

function createCancellationToken() {
  return {
    isCancellationRequested: false,
    onCancellationRequested() { return { dispose() {} }; }
  };
}
