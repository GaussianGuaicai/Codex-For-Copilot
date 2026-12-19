import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import Module from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import { WebSocketServer } from 'ws';
import { resolveTestTempDirectory } from './testTempDirectory.mjs';

// Keep inherited system proxies from bypassing the tests' fetch mocks.
for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) {
  delete process.env[key];
}

const tempDir = await mkdtemp(join(resolveTestTempDirectory(), 'codex-for-copilot-provider-'));
const bundlePath = join(tempDir, 'responsesClient.cjs');
const moduleLoad = Module._load;
const require = createRequire(import.meta.url);

await build({
  entryPoints: ['src/responsesClient.ts'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  outfile: bundlePath,
  external: ['vscode']
});

Module._load = function patchedLoad(request, parent, isMain) {
  if (request === 'vscode') {
    return {
      LanguageModelChatToolMode: {
        Required: 2
      }
    };
  }

  return moduleLoad.call(this, request, parent, isMain);
};

const {
  countInputTokens,
  UnsupportedTokenCountEndpointError,
  createResponsesServerEventHandler,
  disposeReusableResponsesWebSockets,
  isResponsesContinuationMissError,
  isResponsesContinuationMissPayload,
  preconnectCodexResponsesWebSocket,
  shouldBypassProxy,
  streamResponseText
} = require(bundlePath);

try {
  runContinuationMissClassifierSmokeTest(isResponsesContinuationMissPayload);
  await runInputTokenCountStatusSmokeTest(countInputTokens, UnsupportedTokenCountEndpointError);
  await runChatGptCredentialEndpointGuardSmokeTest(streamResponseText, countInputTokens, preconnectCodexResponsesWebSocket);
  runHostedWebSearchEventSmokeTest(createResponsesServerEventHandler);
  runStreamRetryAfterSmokeTest(createResponsesServerEventHandler);
  await runNestedConnectionCauseSmokeTest(streamResponseText);
  await runLimitClassificationSmokeTest(streamResponseText);
  await runHttpTransportSmokeTest(streamResponseText);
  await runHttpRequestRateLimitRetrySmokeTest(streamResponseText);
  await runHttpStreamRateLimitRetrySmokeTest(streamResponseText);
  await runHttpStreamRateLimitAfterOutputSmokeTest(streamResponseText);
  await runProviderVisibleRateLimitSmokeTest(streamResponseText);
  await runRetryBackoffCancellationSmokeTest(streamResponseText);
  await runServerOverloadRetrySmokeTest(streamResponseText);
  await runTruncatedHttpStreamSmokeTest(streamResponseText);
  await runHttpTerminalFailureSmokeTest(streamResponseText);
  await runManagedWebSocketAccountKeyPinningSmokeTest(streamResponseText);
  await runHttpContinuationMissSmokeTest(streamResponseText, isResponsesContinuationMissError);
  await runUnsupportedHttpContinuationSmokeTest(streamResponseText, isResponsesContinuationMissError);
  await runFunctionCallArgumentsDoneSmokeTest(streamResponseText);
  await runAutoFallbackSmokeTest(streamResponseText);
  await runManagedAutoFallbackVisibilitySmokeTest(streamResponseText);
  await runConcurrentCooldownRecoverySmokeTest(streamResponseText);
  await runCrossThreadCooldownRecoverySmokeTest(streamResponseText);
  await runAutoModelNotFoundDoesNotFallbackSmokeTest(streamResponseText);
  await runWebSocketTransportSmokeTest(streamResponseText);
  await runWebSocketStreamRateLimitRetrySmokeTest(streamResponseText);
  await runWebSocketLowercaseNoProxySmokeTest(streamResponseText, shouldBypassProxy);
  await runWebSocketContinuationSmokeTest(streamResponseText);
  await runWebSocketContinuationMissSmokeTest(streamResponseText, isResponsesContinuationMissError);
  await runManagedWebSocketContinuationMissSmokeTest(streamResponseText, isResponsesContinuationMissError);
  await runManagedWebSocketPrewarmContinuationMissSmokeTest(streamResponseText);
  await runManagedWebSocketPrewarmContinuationMissAfterVisibleOutputSmokeTest(streamResponseText);
  await runWebSocketFunctionCallContinuationIntegrityMissSmokeTest(streamResponseText, isResponsesContinuationMissError);
  await runWebSocketSequentialReuseSmokeTest(streamResponseText);
  await runWebSocketConcurrentReuseIsolationSmokeTest(streamResponseText);

  console.log('Smoke tests passed: HTTP, auto fallback, and WebSocket transports are correct.');
} finally {
  disposeReusableResponsesWebSockets();
  Module._load = moduleLoad;
  await rm(tempDir, { recursive: true, force: true });
}

async function runInputTokenCountStatusSmokeTest(countInputTokens, UnsupportedTokenCountEndpointError) {
  let status = 404;
  let requests = 0;
  const server = createServer(async (request, response) => {
    requests += 1;
    for await (const _chunk of request) {
      // Consume the request body.
    }
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(status === 200 ? JSON.stringify({ input_tokens: 37 }) : JSON.stringify({ error: 'unavailable' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    for (const testedStatus of [404, 405, 501, 503, 200]) {
      status = testedStatus;
      let count;
      let error;
      try {
        count = await countInputTokens({
          baseURL: `http://127.0.0.1:${server.address().port}/v1/responses`,
          apiKey: 'test-api-key',
          model: 'gpt-test',
          input: 'Count these tokens.',
          token: createCancellationToken()
        });
      } catch (caught) {
        error = caught;
      }
      const unsupported = [404, 405, 501].includes(status);
      assertEqual(error instanceof UnsupportedTokenCountEndpointError, unsupported, `HTTP ${status} unsupported endpoint classification`);
      if (unsupported) {
        assertEqual(error.status, status, `HTTP ${status} preserves status`);
      } else if (status === 503) {
        assertEqual(error instanceof Error, true, 'temporary server error remains retryable');
      } else {
        assertEqual(error, undefined, 'supported token count succeeds');
        assertEqual(count, 37, 'supported endpoint returns official count');
      }
    }
    assertEqual(requests, 5, 'all token-count statuses are tested');
  } finally {
    server.close();
  }
}

function runHostedWebSearchEventSmokeTest(createEventHandler) {
  const lifecycleEvents = [];
  const rawItems = [];
  const sources = [];
  const handler = createEventHandler({
    model: 'gpt-5.5',
    transport: 'http',
    onTextDelta() {},
    onHostedToolLifecycleEvent(event) {
      lifecycleEvents.push(event);
    },
    onRawResponseItem(item) {
      rawItems.push(item);
    },
    onWebSearchSources(items) {
      sources.push(...items);
    }
  });

  handler({
    type: 'response.web_search_call.searching',
    item_id: 'ws_transport',
    output_index: 0,
    sequence_number: 2
  });
  handler({
    type: 'response.web_search_call.completed',
    item_id: 'ws_transport',
    output_index: 0,
    sequence_number: 3
  });
  handler({
    type: 'response.output_item.done',
    output_index: 1,
    sequence_number: 4,
    item: {
      type: 'web_search_call',
      id: 'ws_transport',
      status: 'completed',
      action: { type: 'search', query: 'OpenAI web search' }
    }
  });
  handler({
    type: 'response.output_item.done',
    output_index: 2,
    sequence_number: 5,
    item: {
      type: 'message',
      id: 'msg_transport',
      role: 'assistant',
      status: 'completed',
      content: [{
        type: 'output_text',
        text: 'Result',
        annotations: [{
          type: 'url_citation',
          url: 'https://example.com/source',
          title: 'Source',
          start_index: 0,
          end_index: 6
        }]
      }]
    }
  });

  assertEqual(lifecycleEvents.length, 2, 'hosted lifecycle events are delivered once per phase');
  assertEqual(lifecycleEvents[0].phase, 'searching', 'hosted searching lifecycle phase is preserved');
  assertEqual(lifecycleEvents[1].phase, 'completed', 'hosted completed lifecycle phase is preserved');
  assertEqual(rawItems[0].type, 'web_search_call', 'completed Web Search raw items are delivered for detailed status projection');
  assertEqual(sources.length, 1, 'web citation source is delivered once');
  assertEqual(sources[0].title, 'Source', 'web citation source title is preserved');
}

async function runNestedConnectionCauseSmokeTest(streamResponseText) {
  const originalFetch = globalThis.fetch;
  let requestCount = 0;
  let capturedError;
  const dnsError = Object.assign(new Error('getaddrinfo ENOTFOUND chatgpt.invalid'), {
    code: 'ENOTFOUND'
  });

  globalThis.fetch = async () => {
    requestCount += 1;
    throw new TypeError('fetch failed', { cause: dnsError });
  };

  try {
    await streamResponseText({
      baseURL: 'https://chatgpt.invalid/backend-api/codex/responses',
      apiKey: 'test-api-key',
      headers: createHeaders(),
      transport: 'http',
      omitMaxOutputTokens: true,
      model: 'gpt-5.5',
      instructions: 'Smoke test instructions',
      input: [{ role: 'user', content: 'Ping' }],
      maxOutputTokens: 32,
      token: createCancellationToken(),
      onTextDelta() {}
    });
  } catch (error) {
    capturedError = error;
  } finally {
    globalThis.fetch = originalFetch;
  }

  assertEqual(requestCount, 3, 'connection failure uses the SDK retry budget');
  assertEqual(
    capturedError?.message,
    'Connection failure while contacting https://chatgpt.invalid/backend-api/codex/responses. The OpenAI SDK automatically retried transient connection errors, but the request still failed. Root cause: getaddrinfo ENOTFOUND chatgpt.invalid',
    'connection failure reports the deepest useful cause'
  );
}

async function runHttpRequestRateLimitRetrySmokeTest(streamResponseText) {
  let requestCount = 0;
  const retryReasons = [];
  const server = createServer((_request, response) => {
    requestCount += 1;
    if (requestCount === 1) {
      response.writeHead(429, {
        'content-type': 'application/json',
        'retry-after-ms': '1'
      });
      response.end(JSON.stringify({
        error: {
          type: 'rate_limit_error',
          code: 'rate_limit_exceeded',
          message: 'Request-level rate limit.',
          param: null
        }
      }));
      return;
    }
    writeSseResponse(response, ['request-level retry']);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    const deltas = [];
    await streamResponseText({
      ...createStreamOptions(`http://127.0.0.1:${address.port}/backend-api/codex/responses`, 'http'),
      onTextDelta: (text) => deltas.push(text),
      onTransportMetrics: (metrics) => {
        if (metrics.retryReason) retryReasons.push(metrics.retryReason);
      }
    });

    assertEqual(requestCount, 2, 'request-level HTTP 429 uses the SDK retry path');
    assertEqual(deltas.join(''), 'request-level retry', 'request-level HTTP 429 returns the retried response');
    assertEqual(retryReasons.length, 0, 'request-level HTTP 429 does not enter the streamed retry path');
  } finally {
    server.close();
  }
}

async function runHttpStreamRateLimitRetrySmokeTest(streamResponseText) {
  let requestCount = 0;
  const retryReasons = [];
  const failures = [];
  const server = createServer((_request, response) => {
    requestCount += 1;
    if (requestCount === 1) {
      writeSseFailedResponse(response, 'rate_limit_exceeded', 'Please try again in 1ms.');
      return;
    }
    writeSseResponse(response, ['retried']);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    const deltas = [];
    await streamResponseText({
      ...createStreamOptions(`http://127.0.0.1:${address.port}/backend-api/codex/responses`, 'http'),
      onTextDelta: (text) => deltas.push(text),
      onResponseFailed: (message) => failures.push(message),
      onTransportMetrics: (metrics) => {
        if (metrics.retryReason) retryReasons.push(metrics.retryReason);
      }
    });

    assertEqual(requestCount, 2, 'HTTP in-stream rate limit retries once');
    assertEqual(deltas.join(''), 'retried', 'HTTP rate-limit retry returns the second response');
    assertEqual(JSON.stringify(retryReasons), JSON.stringify(['stream_rate_limit_exceeded']), 'HTTP retry reason');
    assertEqual(failures.length, 0, 'recovered HTTP rate limit is not reported as terminal');
  } finally {
    server.close();
  }
}

async function runHttpStreamRateLimitAfterOutputSmokeTest(streamResponseText) {
  let requestCount = 0;
  const failures = [];
  const server = createServer((_request, response) => {
    requestCount += 1;
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('data: {"type":"response.output_text.delta","delta":"visible"}\n\n');
    response.write('data: {"type":"response.failed","response":{"id":"resp_limited","status":"failed","error":{"code":"rate_limit_exceeded","message":"Please try again in 1ms."}}}\n\n');
    response.end('data: [DONE]\n\n');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    let capturedError;
    try {
      await streamResponseText({
        ...createStreamOptions(`http://127.0.0.1:${address.port}/backend-api/codex/responses`, 'http'),
        onTextDelta() {},
        onResponseFailed: (message) => failures.push(message)
      });
    } catch (error) {
      capturedError = error;
    }

    assertEqual(requestCount, 1, 'HTTP rate limit after visible output is not retried');
    assertEqual(capturedError?.name === 'ResponsesRateLimitedError', true, 'HTTP rate limit surfaces a real error');
    assertEqual(failures.length, 1, 'unsafe HTTP rate limit is reported as terminal');
  } finally {
    server.close();
  }
}

async function runProviderVisibleRateLimitSmokeTest(streamResponseText) {
  const requestCounts = { http: 0, websocket: 0 };
  const events = [{
    type: 'response.output_item.done',
    output_index: 0,
    item: {
      type: 'web_search_call',
      id: 'ws_provider_visible',
      status: 'completed',
      action: { type: 'search', query: 'provider-visible search' }
    }
  }, {
    type: 'response.failed',
    response: {
      id: 'resp_provider_visible_limited',
      status: 'failed',
      error: { code: 'rate_limit_exceeded', message: 'Please try again in 1ms.' }
    }
  }];
  const server = createServer();
  const webSocketServer = new WebSocketServer({ noServer: true });
  server.on('request', (_request, response) => {
    requestCounts.http += 1;
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const event of events) response.write(`data: ${JSON.stringify(event)}\n\n`);
    response.end('data: [DONE]\n\n');
  });
  server.on('upgrade', (request, socket, head) => {
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit('connection', webSocket, request);
    });
  });
  webSocketServer.on('connection', (webSocket) => {
    webSocket.once('message', () => {
      requestCounts.websocket += 1;
      for (const event of events) webSocket.send(JSON.stringify(event));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    const baseURL = `http://127.0.0.1:${address.port}/backend-api/codex/responses`;
    for (const transport of ['http', 'websocket']) {
      let providerVisible = false;
      let rawItemCount = 0;
      let capturedError;
      try {
        await streamResponseText({
          ...createStreamOptions(baseURL, transport),
          onRawResponseItem: () => {
            rawItemCount += 1;
            providerVisible = true;
          },
          hasProviderVisibleOutput: () => providerVisible
        });
      } catch (error) {
        capturedError = error;
      }
      assertEqual(requestCounts[transport], 1, `${transport} provider-visible hosted search blocks rate-limit retry`);
      assertEqual(rawItemCount, 1, `${transport} provider-visible hosted search is delivered once`);
      assertEqual(capturedError instanceof Error, true, `${transport} provider-visible rate limit surfaces`);
    }
  } finally {
    webSocketServer.close();
    server.close();
  }
}

async function runRetryBackoffCancellationSmokeTest(streamResponseText) {
  let requestCount = 0;
  let cancellationTimer;
  const token = createMutableCancellationToken();
  const server = createServer((_request, response) => {
    requestCount += 1;
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write(`data: ${JSON.stringify({
      type: 'response.failed',
      response: {
        id: 'resp_limited',
        status: 'failed',
        error: {
          code: 'rate_limit_exceeded',
          message: 'Rate limit exceeded.',
          headers: { 'Retry-After': '120' }
        }
      }
    })}\n\n`);
    response.end('data: [DONE]\n\n');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    await streamResponseText({
      ...createStreamOptions(`http://127.0.0.1:${address.port}/backend-api/codex/responses`, 'http'),
      token,
      onTransportMetrics: (metrics) => {
        if (metrics.retryReason === 'stream_rate_limit_exceeded') {
          cancellationTimer = setTimeout(() => token.cancel(), 0);
        }
      }
    });
    assertEqual(requestCount, 1, 'cancellation during retry backoff prevents another attempt');
  } finally {
    clearTimeout(cancellationTimer);
    server.close();
  }
}

async function runServerOverloadRetrySmokeTest(streamResponseText) {
  const message = 'Our servers are currently overloaded. Please try again later.';
  let scenario;
  let requests;
  let httpRequests;
  let requestTimes;
  const server = createServer((_request, response) => {
    httpRequests += 1;
    requests += 1;
    requestTimes.push(performance.now());
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const event of eventsForAttempt()) response.write(`data: ${JSON.stringify(event)}\n\n`);
    response.end('data: [DONE]\n\n');
  });
  const webSocketServer = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit('connection', webSocket, request);
    });
  });
  webSocketServer.on('connection', (webSocket) => {
    webSocket.once('message', () => {
      requests += 1;
      requestTimes.push(performance.now());
      for (const event of eventsForAttempt()) webSocket.send(JSON.stringify(event));
    });
  });

  function eventsForAttempt() {
    if (requests > 1 && scenario !== 'exhausted') {
      return [
        { type: 'response.output_text.delta', delta: 'recovered' },
        { type: 'response.completed', response: { id: 'resp_overload_recovered', status: 'completed' } }
      ];
    }
    const failure = scenario === 'sdk-error' || scenario === 'stream-error'
      ? { type: 'error', error: { code: 'server_error', message } }
      : { type: 'response.failed', response: { id: 'resp_overloaded', status: 'failed', error: { code: 'server_error', message } } };
    if (scenario === 'visible-text') {
      return [{ type: 'response.output_text.delta', delta: 'visible' }, failure];
    }
    if (scenario === 'visible-reasoning') {
      return [{ type: 'response.reasoning_text.delta', item_id: 'reasoning', delta: 'thinking' }, failure];
    }
    if (scenario === 'tool-arguments') {
      return [
        { type: 'response.output_item.added', output_index: 0, item: { type: 'function_call', id: 'tool_item', call_id: 'call_1', name: 'test_tool', arguments: '' } },
        { type: 'response.function_call_arguments.done', item_id: 'tool_item', output_index: 0, arguments: '{}' },
        failure
      ];
    }
    if (scenario === 'visible-tool') {
      return [{ type: 'response.output_item.done', output_index: 0, item: {
        type: 'web_search_call', id: 'ws_overload', status: 'completed',
        action: { type: 'search', query: 'visible search' }
      } }, failure];
    }
    if (scenario === 'other-error') {
      failure.response.error.message = 'A different server error.';
    }
    return [failure];
  }

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    const baseURL = `http://127.0.0.1:${address.port}/backend-api/codex/responses`;
    for (const testCase of [
      { transport: 'http', scenario: 'failed', expectedRequests: 2 },
      { transport: 'http', scenario: 'stream-error', expectedRequests: 2 },
      { transport: 'websocket', scenario: 'sdk-error', expectedRequests: 2 },
      { transport: 'websocket', scenario: 'failed', expectedRequests: 2 },
      { transport: 'auto', scenario: 'sdk-error', managed: true, expectedRequests: 2 },
      { transport: 'http', scenario: 'exhausted', expectedRequests: 3, error: true },
      { transport: 'websocket', scenario: 'visible-text', expectedRequests: 1, error: true },
      { transport: 'http', scenario: 'visible-reasoning', expectedRequests: 1, error: true },
      { transport: 'websocket', scenario: 'tool-arguments', expectedRequests: 1, error: true },
      { transport: 'http', scenario: 'visible-tool', expectedRequests: 1, error: true },
      { transport: 'http', scenario: 'other-error', expectedRequests: 1, error: true },
      { transport: 'auto', scenario: 'sdk-error', cancel: true, expectedRequests: 1 }
    ]) {
      scenario = testCase.scenario;
      requests = 0;
      httpRequests = 0;
      requestTimes = [];
      let providerVisible = false;
      let error;
      let cancellationTimer;
      const failures = [];
      const retryReasons = [];
      const retryTimes = [];
      const deltas = [];
      const token = createMutableCancellationToken();
      const managedOptions = testCase.managed ? {
        compatibilityProfile: { enabled: true, endpointKey: baseURL },
        authIdentity: 'codexAuth:overload-test',
        identity: {
          installationId: '11111111-1111-4111-8111-111111111111',
          sessionId: 'overload-test', threadId: 'overload-test-thread',
          turnId: 'overload-test-turn', windowId: '55555555-5555-4555-8555-555555555555'
        },
        websocketPrewarm: 'disabled'
      } : {};
      try {
        await streamResponseText({
          ...createStreamOptions(baseURL, testCase.transport),
          ...managedOptions,
          token,
          onTextDelta: (text) => deltas.push(text),
          onReasoningDelta() {},
          onToolCallArgumentsDone() {},
          onRawResponseItem: () => { providerVisible = true; },
          hasProviderVisibleOutput: () => providerVisible,
          onResponseFailed: (value) => failures.push(value),
          onTransportMetrics: (metrics) => {
            if (metrics.retryReason === 'stream_server_overloaded') {
              retryReasons.push(metrics.retryReason);
              retryTimes.push(performance.now());
              if (testCase.cancel) cancellationTimer = setTimeout(() => token.cancel(), 0);
            }
          }
        });
      } catch (caught) {
        error = caught;
      } finally {
        clearTimeout(cancellationTimer);
      }
      const label = `${testCase.transport} ${scenario}${testCase.managed ? ' managed' : ''}`;
      assertEqual(requests, testCase.expectedRequests, `${label} request count`);
      assertEqual(Boolean(error), Boolean(testCase.error), `${label} error outcome`);
      assertEqual(failures.length, testCase.error ? 1 : 0, `${label} terminal failure count`);
      assertEqual(retryReasons.length, testCase.cancel ? 1 : testCase.expectedRequests - 1, `${label} retry count`);
      for (let index = 0; index < requestTimes.length - 1; index += 1) {
        assertEqual(requestTimes[index + 1] - retryTimes[index] >= 950 * 2 ** index, true, `${label} backoff ${index + 1}`);
      }
      if (!testCase.error && !testCase.cancel) {
        assertEqual(deltas.join(''), 'recovered', `${label} successful output`);
      }
      if (testCase.transport === 'auto') {
        assertEqual(httpRequests, 0, `${label} does not fall back to HTTP`);
      }
    }
  } finally {
    for (const socket of webSocketServer.clients) socket.terminate();
    webSocketServer.close();
    server.close();
  }
}

function runStreamRetryAfterSmokeTest(createEventHandler) {
  const handle = createEventHandler(createStreamOptions('http://127.0.0.1/responses', 'http'));
  const responseFailed = captureThrownError(() => handle({
    type: 'response.failed',
    response: {
      id: 'resp_header_delay',
      status: 'failed',
      error: {
        code: 'rate_limit_exceeded',
        message: 'Please try again in 9 seconds.',
        headers: { 'rEtRy-AfTeR': '2' }
      }
    }
  }));
  assertEqual(responseFailed?.name, 'ResponsesRateLimitedError', 'response.failed header remains rate limited');
  assertEqual(responseFailed?.retryDelayMs, 2_000, 'response.failed nested header overrides message advice');

  const nestedPrecedence = captureThrownError(() => handle({
    type: 'error',
    headers: { 'Retry-After': '7' },
    error: {
      code: 'rate_limit_exceeded',
      message: 'Rate limit exceeded.',
      headers: { 'Retry-After': '3' }
    }
  }));
  assertEqual(nestedPrecedence?.retryDelayMs, 3_000, 'error nested header precedes top-level header');

  const topLevelFallback = captureThrownError(() => handle({
    type: 'error',
    headers: { 'retry-after': '4' },
    error: {
      code: 'rate_limit_exceeded',
      message: 'Please try again in 8 seconds.',
      headers: { 'Retry-After': '1.5' }
    }
  }));
  assertEqual(topLevelFallback?.retryDelayMs, 4_000, 'invalid nested header falls back to top-level header');

  const messageFallback = captureThrownError(() => handle({
    type: 'response.failed',
    response: {
      id: 'resp_invalid_header',
      status: 'failed',
      error: {
        code: 'rate_limit_exceeded',
        message: 'Please try again in 6ms.',
        headers: { 'Retry-After': '999999999999999999999' }
      }
    }
  }));
  assertEqual(messageFallback?.retryDelayMs, 6, 'unsafe nested header falls back to message advice');

  const quota = captureThrownError(() => handle({
    type: 'error',
    headers: { 'Retry-After': '1' },
    error: {
      code: 'insufficient_quota',
      message: 'Account credit balance exhausted.',
      headers: { 'Retry-After': '2' }
    }
  }));
  assertEqual(quota?.name, 'ResponsesQuotaExceededError', 'Retry-After does not make quota errors retryable');

  const originalNow = Date.now;
  Date.now = () => Date.parse('Wed, 21 Oct 2026 12:00:00 GMT');
  try {
    for (const [header, expected] of [
      ['Wed, 21 Oct 2026 12:00:05 GMT', 5_000],
      ['Wed, 21 Oct 2026 11:59:59 GMT', 6],
      ['Tue, 31 Feb 2026 12:00:00 GMT', 6],
      ['Fri, 23 Oct 2026 12:00:00 GMT', 6],
      ['-1', 6],
      ['1e3', 6],
      ['0', 0],
      [' 2 ', 2_000]
    ]) {
      const error = captureThrownError(() => handle({
        type: 'error',
        error: {
          code: 'rate_limit_exceeded',
          message: 'Please try again in 6ms.',
          headers: { 'Retry-After': header }
        }
      }));
      assertEqual(error?.retryDelayMs, expected, `Retry-After boundary: ${header}`);
    }
  } finally {
    Date.now = originalNow;
  }

  const terminal = captureThrownError(() => handle({
    type: 'error',
    error: { code: 'invalid_request_error', message: 'Invalid request.', headers: { 'Retry-After': '2' } }
  }));
  assertEqual(terminal?.name, 'Error', 'Retry-After does not make non-rate errors retryable');
}

function captureThrownError(callback) {
  try {
    callback();
  } catch (error) {
    return error;
  }
  throw new Error('Expected callback to throw.');
}

async function runTruncatedHttpStreamSmokeTest(streamResponseText) {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('data: {"type":"response.output_text.delta","delta":"partial"}\n\n');
    response.end('data: [DONE]\n\n');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    let capturedError;
    try {
      await streamResponseText(createStreamOptions(
        `http://127.0.0.1:${address.port}/backend-api/codex/responses`,
        'http'
      ));
    } catch (error) {
      capturedError = error;
    }
    assertEqual(
      capturedError?.message,
      'Responses HTTP stream ended before a terminal event.',
      'truncated HTTP stream rejects without a terminal event'
    );
  } finally {
    server.close();
  }
}

async function runHttpTerminalFailureSmokeTest(streamResponseText) {
  const events = [{
    type: 'response.incomplete',
    response: {
      id: 'resp_incomplete',
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
      usage: { input_tokens: 10, output_tokens: 3, total_tokens: 13 },
      output: [{ type: 'function_call', name: 'must_not_run', call_id: 'partial_call', arguments: '{}', status: 'incomplete' }]
    }
  }, {
    type: 'error',
    code: 'server_error',
    message: 'Responses stream error.',
    param: null
  }, {
    type: 'response.failed',
    response: {
      id: 'resp_failed',
      status: 'failed',
      error: { code: 'server_error', message: 'Responses request failed.' }
    }
  }];
  let requestCount = 0;
  const server = createServer((_request, response) => {
    const event = events[requestCount];
    requestCount += 1;
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    if (event.type === 'response.incomplete') {
      response.write(`data: ${JSON.stringify({ type: 'response.output_item.done', item: event.response.output[0] })}\n\n`);
    }
    response.write(`data: ${JSON.stringify(event)}\n\n`);
    response.end('data: [DONE]\n\n');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    const baseURL = `http://127.0.0.1:${address.port}/backend-api/codex/responses`;
    const expectedMessages = [
      'Responses API response incomplete (max_output_tokens).',
      'Responses stream error.',
      'Responses request failed.'
    ];
    for (const expectedMessage of expectedMessages) {
      const failures = [];
      const tools = [];
      const rawItems = [];
      let completed = 0;
      let capturedError;
      try {
        await streamResponseText({
          ...createStreamOptions(baseURL, 'http'),
          onToolCall: (tool) => tools.push(tool),
          onRawResponseItem: (item) => rawItems.push(item),
          onResponseCompleted: () => { completed += 1; },
          onResponseFailed: (message) => failures.push(message)
        });
      } catch (error) {
        capturedError = error;
      }
      assertEqual(capturedError?.message, expectedMessage, `${expectedMessage} surfaces as the terminal error`);
      assertEqual(JSON.stringify(failures), JSON.stringify([expectedMessage]), `${expectedMessage} reports one failure callback`);
      assertEqual(completed, 0, 'terminal failure cannot complete the response');
      if (capturedError?.name === 'ResponsesIncompleteError' || expectedMessage.includes('max_output_tokens')) {
        assertEqual(capturedError.name, 'ResponsesIncompleteError', 'incomplete response has a typed error');
        assertEqual(capturedError.reason, 'max_output_tokens', 'incomplete reason is retained');
        assertEqual(capturedError.responseId, 'resp_incomplete', 'incomplete response ID is retained');
        assertEqual(capturedError.usage?.total_tokens, 13, 'incomplete usage is retained');
        assertEqual(tools.length, 0, 'incomplete tool is not reported');
        assertEqual(rawItems.length, 0, 'incomplete item is not available for replay');
      }
    }
    assertEqual(requestCount, events.length, 'intentional terminal failures are not retried as truncation');
  } finally {
    server.close();
  }
}

async function runManagedWebSocketAccountKeyPinningSmokeTest(streamResponseText) {
  const accountKey = 'managed-account-a-key';
  const snapshotKeys = [];
  const recoveryContexts = [];
  const upgrades = [];
  const sockets = new Set();
  let connectionCount = 0;
  const credential = (accessToken, accountId = 'managed-account-a-id', selectedAccountKey = accountKey) => ({
    accessToken,
    accountId,
    accountKey: selectedAccountKey,
    revision: accessToken
  });
  const authManager = {
    async getCredentialSnapshot(key) {
      snapshotKeys.push(key);
      return key === accountKey
        ? credential('managed-account-a-old-token')
        : credential('managed-account-b-token', 'managed-account-b-id', 'managed-account-b-key');
    },
    async recoverFromUnauthorized(context) {
      recoveryContexts.push(context);
      return credential('managed-account-a-new-token');
    }
  };
  const server = createServer((_request, response) => {
    response.writeHead(500);
    response.end('Managed WebSocket auth recovery must not use HTTP.');
  });
  const webSocketServer = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    upgrades.push({
      authorization: request.headers.authorization,
      accountId: request.headers['chatgpt-account-id']
    });
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit('connection', webSocket, request);
    });
  });
  webSocketServer.on('connection', (webSocket) => {
    connectionCount += 1;
    const connectionIndex = connectionCount;
    sockets.add(webSocket);
    webSocket.once('close', () => sockets.delete(webSocket));
    webSocket.once('message', () => {
      if (connectionIndex === 1) {
        webSocket.send(JSON.stringify({
          type: 'error',
          error: {
            type: 'authentication_error',
            message: '401 Unauthorized'
          },
          status: 401
        }));
        return;
      }
      webSocket.send(JSON.stringify({
        type: 'response.completed',
        response: { id: 'resp_managed_account_a', status: 'completed' }
      }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    const baseURL = `http://127.0.0.1:${address.port}/backend-api/codex/responses`;
    await streamResponseText({
      ...createStreamOptions(baseURL, 'websocket'),
      apiKey: 'managed-account-a-old-token',
      headers: {
        'User-Agent': 'local.codex-for-copilot/1.0.1 Codex-Extension',
        'ChatGPT-Account-ID': 'managed-account-a-id'
      },
      authManager,
      accountKey,
      compatibilityProfile: { enabled: true, endpointKey: baseURL },
      authIdentity: 'codexAuth:managed-account-a-id',
      identity: {
        installationId: '11111111-1111-4111-8111-111111111111',
        sessionId: 'managed-account-pinning',
        threadId: 'managed-account-pinning-thread',
        turnId: 'managed-account-pinning-turn',
        windowId: '55555555-5555-4555-8555-555555555555'
      },
      websocketPrewarm: 'disabled',
      requestCompression: 'disabled'
    });

    assertEqual(connectionCount, 2, 'managed WebSocket 401 recovery opens one replacement connection');
    assertEqual(JSON.stringify(snapshotKeys), JSON.stringify([accountKey]), 'managed WebSocket credential snapshot stays on account A');
    assertEqual(JSON.stringify(recoveryContexts.map((context) => context.accountKey)), JSON.stringify([accountKey]), 'managed WebSocket 401 recovery stays on account A');
    assertEqual(
      JSON.stringify(upgrades),
      JSON.stringify([
        { authorization: 'Bearer managed-account-a-old-token', accountId: 'managed-account-a-id' },
        { authorization: 'Bearer managed-account-a-new-token', accountId: 'managed-account-a-id' }
      ]),
      'managed WebSocket replacement connection uses refreshed account A credentials'
    );
  } finally {
    for (const socket of sockets) {
      socket.terminate();
    }
    webSocketServer.close();
    server.close();
  }
}

async function runWebSocketStreamRateLimitRetrySmokeTest(streamResponseText) {
  let requestCount = 0;
  let connectionCount = 0;
  const deltas = [];
  const server = createServer();
  const webSocketServer = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      connectionCount += 1;
      webSocketServer.emit('connection', webSocket, request);
    });
  });
  webSocketServer.on('connection', (webSocket) => {
    webSocket.once('message', () => {
      requestCount += 1;
      if (requestCount === 1) {
        webSocket.send(JSON.stringify({
          type: 'response.failed',
          response: {
            id: 'resp_limited',
            status: 'failed',
            error: { code: 'rate_limit_exceeded', message: 'Please try again in 1ms.' }
          }
        }));
        return;
      }
      webSocket.send(JSON.stringify({ type: 'response.output_text.delta', delta: 'retried' }));
      webSocket.send(JSON.stringify({
        type: 'response.completed',
        response: { id: 'resp_retried', status: 'completed' }
      }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    await streamResponseText({
      ...createStreamOptions(`http://127.0.0.1:${address.port}/backend-api/codex/responses`, 'websocket'),
      onTextDelta: (text) => deltas.push(text)
    });
    assertEqual(requestCount, 2, 'WebSocket in-stream rate limit retries once');
    assertEqual(connectionCount, 2, 'failed WebSocket is discarded before retry');
    assertEqual(deltas.join(''), 'retried', 'WebSocket rate-limit retry returns the second response');
  } finally {
    webSocketServer.close();
    server.close();
  }
}

function createStreamOptions(baseURL, transport) {
  return {
    baseURL,
    apiKey: 'test-api-key',
    headers: createHeaders(),
    transport,
    omitMaxOutputTokens: true,
    model: 'gpt-5.5',
    instructions: 'Smoke test instructions',
    input: [{ role: 'user', content: 'Ping' }],
    maxOutputTokens: 32,
    token: createCancellationToken(),
    onTextDelta() {}
  };
}

function runContinuationMissClassifierSmokeTest(isContinuationMissPayload) {
  const exactPayload = {
    code: 'previous_response_not_found',
    param: 'previous_response_id'
  };
  const invalidPreviousResponseIdPayload = {
    type: 'invalid_request_error',
    message: 'Invalid previous_response_id.'
  };
  assertEqual(isContinuationMissPayload(exactPayload), true, 'exact continuation code and param classify');
  assertEqual(
    isContinuationMissPayload({ code: 'previous_response_not_found' }),
    true,
    'missing continuation param classifies'
  );
  assertEqual(
    isContinuationMissPayload({ code: 'previous_response_not_found', param: 'input' }),
    false,
    'conflicting continuation param does not classify'
  );
  assertEqual(
    isContinuationMissPayload(new Error('Backend prose mentioned previous_response_not_found during diagnostics.')),
    false,
    'unstructured prose does not classify'
  );
  assertEqual(
    isContinuationMissPayload({ status: 400, error: invalidPreviousResponseIdPayload }),
    true,
    'exact invalid previous response message classifies'
  );
  assertEqual(
    isContinuationMissPayload(new Error('Invalid previous_response_id.')),
    true,
    'managed response failure message classifies'
  );
  assertEqual(
    isContinuationMissPayload(new Error('Invalid `previous_response_id`.')),
    true,
    'quoted managed response failure message classifies'
  );
  assertEqual(
    isContinuationMissPayload(new Error('Backend prose mentioned Invalid previous_response_id. during diagnostics.')),
    false,
    'surrounding invalid previous response prose does not classify'
  );
  assertEqual(
    isContinuationMissPayload(new Error('Backend prose mentioned Invalid `previous_response_id`. during diagnostics.')),
    false,
    'surrounding quoted invalid previous response prose does not classify'
  );
  assertEqual(
    isContinuationMissPayload(new Error(JSON.stringify({ error: exactPayload }))),
    true,
    'bounded JSON Error.message envelope classifies'
  );
  assertEqual(
    isContinuationMissPayload(new Error(JSON.stringify({ message: 'previous_response_not_found' }))),
    false,
    'JSON prose without an exact code does not classify'
  );

  const customErrorWrapper = new Error('Generic SDK rejection');
  customErrorWrapper.error = { error: exactPayload };
  assertEqual(isContinuationMissPayload(customErrorWrapper), true, 'custom Error.error wrapper classifies');

  const causedError = new Error('Outer SDK rejection', {
    cause: Object.assign(new Error('APIError-like rejection'), {
      status: 400,
      error: exactPayload
    })
  });
  assertEqual(isContinuationMissPayload(causedError), true, 'nested Error.cause APIError-like wrapper classifies');

  const cyclic = {};
  cyclic.cause = cyclic;
  assertEqual(isContinuationMissPayload(cyclic), false, 'cyclic wrapper terminates without classifying');

  let getterInvocationCount = 0;
  const unreadableWrapper = new Error('Unreadable custom wrapper');
  Object.defineProperty(unreadableWrapper, 'error', {
    get() {
      getterInvocationCount += 1;
      return { error: exactPayload };
    }
  });
  unreadableWrapper.cause = { error: exactPayload };
  assertEqual(isContinuationMissPayload(unreadableWrapper), true, 'accessor is skipped while data-descriptor cause classifies');
  assertEqual(getterInvocationCount, 0, 'error envelope getter is never invoked');

  let overlyDeep = exactPayload;
  for (let depth = 0; depth < 9; depth += 1) {
    overlyDeep = { cause: overlyDeep };
  }
  assertEqual(isContinuationMissPayload(overlyDeep), false, 'payload beyond traversal depth does not classify');

  const overlyWide = createErrorEnvelopeTree(4);
  let lastLeaf = overlyWide;
  for (let depth = 0; depth < 4; depth += 1) {
    lastLeaf = lastLeaf.message;
  }
  lastLeaf.code = 'previous_response_not_found';
  lastLeaf.param = 'previous_response_id';
  assertEqual(isContinuationMissPayload(overlyWide), false, 'payload beyond traversal node budget does not classify');

  const oversizedMessage = JSON.stringify({
    error: exactPayload,
    padding: 'x'.repeat(17 * 1024)
  });
  assertEqual(
    isContinuationMissPayload(new Error(oversizedMessage)),
    false,
    'oversized JSON Error.message is not parsed'
  );
}

function createErrorEnvelopeTree(depth) {
  if (depth === 0) {
    return {};
  }
  return {
    error: createErrorEnvelopeTree(depth - 1),
    cause: createErrorEnvelopeTree(depth - 1),
    message: createErrorEnvelopeTree(depth - 1)
  };
}

async function runHttpTransportSmokeTest(streamResponseText) {
  let capturedRequest;
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) {
      chunks.push(chunk);
    }

    capturedRequest = {
      method: request.method,
      url: request.url,
      authorization: request.headers.authorization,
      userAgent: request.headers['user-agent'],
      accountId: request.headers['chatgpt-account-id'],
      body: JSON.parse(Buffer.concat(chunks).toString('utf8'))
    };

    writeSseResponse(response, [
      {
        type: 'response.reasoning_summary_part.added',
        item_id: 'rs_http',
        summary_index: 1,
        output_index: 0,
        sequence_number: 1,
        part: { type: 'summary_text', text: '' }
      },
      {
        type: 'response.reasoning_summary_text.delta',
        item_id: 'rs_http',
        summary_index: 1,
        output_index: 0,
        delta: 'Brief plan'
      },
      {
        type: 'response.reasoning_summary_text.done',
        item_id: 'rs_http',
        summary_index: 1,
        output_index: 0,
        text: 'Brief plan'
      },
      {
        type: 'response.reasoning_summary_part.added',
        item_id: 'rs_http',
        summary_index: 1,
        output_index: 0,
        sequence_number: 2,
        part: { type: 'summary_text', text: '' }
      },
      {
        type: 'response.reasoning_summary_text.delta',
        item_id: 'rs_http',
        summary_index: 1,
        output_index: 0,
        delta: 'Next step'
      },
      {
        type: 'response.reasoning_summary_text.done',
        item_id: 'rs_http',
        summary_index: 1,
        output_index: 0,
        text: 'Next step'
      },
      {
        type: 'response.reasoning_summary_text.delta',
        item_id: 'rs_fallback',
        summary_index: 0,
        output_index: 0,
        delta: 'Fallback one'
      },
      {
        type: 'response.reasoning_summary_text.done',
        item_id: 'rs_fallback',
        summary_index: 0,
        output_index: 0,
        text: 'Fallback one'
      },
      {
        type: 'response.reasoning_summary_text.delta',
        item_id: 'rs_fallback',
        summary_index: 0,
        output_index: 0,
        delta: 'Fallback two'
      },
      {
        type: 'response.reasoning_summary_text.done',
        item_id: 'rs_fallback',
        summary_index: 0,
        output_index: 0,
        text: 'Fallback two'
      },
      { type: 'response.output_text.delta', delta: 'hello' },
      { type: 'response.output_text.delta', delta: ' world' }
    ]);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    const deltas = [];
    const reasoningDeltas = [];
    const reasoningLifecycleEvents = [];

    await streamResponseText({
      baseURL: `http://127.0.0.1:${address.port}/backend-api/codex/responses`,
      apiKey: 'test-api-key',
      headers: createHeaders(),
      transport: 'http',
      omitMaxOutputTokens: true,
      model: 'gpt-5.5',
      instructions: 'Smoke test instructions',
      input: [{ role: 'user', content: 'Ping' }],
      maxOutputTokens: 32,
      token: createCancellationToken(),
      onTextDelta: (text) => deltas.push(text),
      onReasoningDelta: (delta) => reasoningDeltas.push(delta),
      onReasoningLifecycleEvent: (event) => reasoningLifecycleEvents.push(event)
    });

    assertHttpRequest(capturedRequest, '/backend-api/codex/responses');
    assertEqual(deltas.join(''), 'hello world', 'HTTP streamed text');
    assertEqual(JSON.stringify(reasoningDeltas), JSON.stringify([{
      source: 'summary', text: 'Brief plan', itemId: 'rs_http', partIndex: 1, outputIndex: 0,
      presentationId: 'summary-part:1'
    }, {
      source: 'summary', text: 'Next step', itemId: 'rs_http', partIndex: 1, outputIndex: 0,
      presentationId: 'summary-part:2'
    }, {
      source: 'summary', text: 'Fallback one', itemId: 'rs_fallback', partIndex: 0, outputIndex: 0,
      presentationId: 'summary-fallback:1'
    }, {
      source: 'summary', text: 'Fallback two', itemId: 'rs_fallback', partIndex: 0, outputIndex: 0,
      presentationId: 'summary-fallback:2'
    }]), 'HTTP normalizes reasoning summary item identity');
    assertEqual(JSON.stringify(reasoningLifecycleEvents), JSON.stringify([
      { phase: 'part-added', source: 'summary', itemId: 'rs_http', partIndex: 1, outputIndex: 0, presentationId: 'summary-part:1', sequenceNumber: 1 },
      { phase: 'text-started', source: 'summary', itemId: 'rs_http', partIndex: 1, outputIndex: 0, presentationId: 'summary-part:1', textLength: 10 },
      { phase: 'text-completed', source: 'summary', itemId: 'rs_http', partIndex: 1, outputIndex: 0, presentationId: 'summary-part:1', textLength: 10 },
      { phase: 'part-added', source: 'summary', itemId: 'rs_http', partIndex: 1, outputIndex: 0, presentationId: 'summary-part:2', sequenceNumber: 2 },
      { phase: 'text-started', source: 'summary', itemId: 'rs_http', partIndex: 1, outputIndex: 0, presentationId: 'summary-part:2', textLength: 9 },
      { phase: 'text-completed', source: 'summary', itemId: 'rs_http', partIndex: 1, outputIndex: 0, presentationId: 'summary-part:2', textLength: 9 },
      { phase: 'text-started', source: 'summary', itemId: 'rs_fallback', partIndex: 0, outputIndex: 0, presentationId: 'summary-fallback:1', textLength: 12 },
      { phase: 'text-completed', source: 'summary', itemId: 'rs_fallback', partIndex: 0, outputIndex: 0, presentationId: 'summary-fallback:1', textLength: 12 },
      { phase: 'text-started', source: 'summary', itemId: 'rs_fallback', partIndex: 0, outputIndex: 0, presentationId: 'summary-fallback:2', textLength: 12 },
      { phase: 'text-completed', source: 'summary', itemId: 'rs_fallback', partIndex: 0, outputIndex: 0, presentationId: 'summary-fallback:2', textLength: 12 }
    ]), 'reasoning lifecycle logs structural boundaries without retaining reasoning text');
  } finally {
    server.close();
  }
}

async function runUnsupportedHttpContinuationSmokeTest(streamResponseText, isContinuationMiss) {
  const rejection = 'Unsupported parameter: previous_response_id';
  const cases = [
    { label: 'top-level detail', body: { detail: rejection }, expected: true },
    { label: 'structured message', body: { error: { message: rejection } }, expected: true },
    { label: 'structured detail', body: { error: { detail: rejection } }, expected: true },
    { label: 'no previous id', body: { detail: rejection }, previousResponseId: undefined, expected: false },
    { label: 'other parameter', body: { detail: 'Unsupported parameter: temperature' }, expected: false },
    { label: 'ordinary bad request', body: { detail: 'Invalid input' }, expected: false },
    { label: 'diagnostic prose', body: { detail: `Backend mentioned ${rejection} during diagnostics.` }, expected: false },
    { label: 'wrong status', body: { detail: rejection }, status: 422, expected: false }
  ];
  let activeCase;
  let requestCount = 0;
  const server = createServer(async (request, response) => {
    for await (const _chunk of request) {
      // Consume the request before returning the actual SDK error envelope.
    }
    requestCount += 1;
    response.writeHead(activeCase.status ?? 400, { 'content-type': 'application/json' });
    response.end(JSON.stringify(activeCase.body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    for (const testCase of cases) {
      activeCase = testCase;
      requestCount = 0;
      let capturedError;
      try {
        await streamResponseText({
          baseURL: `http://127.0.0.1:${server.address().port}/backend-api/codex/responses`,
          apiKey: 'test-api-key',
          headers: createHeaders(),
          transport: 'http',
          previousResponseId: 'previousResponseId' in testCase ? testCase.previousResponseId : 'resp_unsupported',
          omitMaxOutputTokens: true,
          model: 'gpt-5.5',
          instructions: 'Smoke test instructions',
          input: [{ role: 'user', content: 'Continue.' }],
          maxOutputTokens: 32,
          token: createCancellationToken(),
          onTextDelta() {}
        });
      } catch (error) {
        capturedError = error;
      }
      assertEqual(capturedError instanceof Error, true, `${testCase.label} surfaces an error`);
      assertEqual(isContinuationMiss(capturedError), testCase.expected, `${testCase.label} classification`);
      assertEqual(requestCount, 1, `${testCase.label} client does not retry`);
      if (testCase.expected) {
        assertEqual(capturedError.previousResponseId, 'resp_unsupported', `${testCase.label} response id`);
        assertEqual(capturedError.disableReuseUntilExpiry, true, `${testCase.label} disables reuse`);
        assertEqual(capturedError.reason, 'unsupported', `${testCase.label} records unsupported classification`);
        assertEqual(capturedError.cause?.status, 400, `${testCase.label} preserves SDK cause`);
      }
    }
  } finally {
    server.close();
  }
}

async function runHttpContinuationMissSmokeTest(streamResponseText, isResponsesContinuationMissError) {
  let requestCount = 0;
  const server = createServer(async (request, response) => {
    requestCount += 1;
    for await (const _chunk of request) {
      // Consume the request before returning the structured SDK APIError response.
    }
    response.writeHead(400, { 'content-type': 'application/json' });
    response.end(JSON.stringify({
      error: {
        type: 'invalid_request_error',
        code: 'previous_response_not_found',
        message: 'Remote continuation details must not control classification.',
        param: 'previous_response_id'
      }
    }));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    let capturedError;
    try {
      await streamResponseText({
        baseURL: `http://127.0.0.1:${address.port}/backend-api/codex/responses`,
        apiKey: 'test-api-key',
        headers: createHeaders(),
        transport: 'http',
        previousResponseId: 'resp_http_missing',
        omitMaxOutputTokens: true,
        model: 'gpt-5.5',
        instructions: 'Smoke test instructions',
        input: [{ role: 'user', content: 'Continue.' }],
        maxOutputTokens: 32,
        token: createCancellationToken(),
        onTextDelta() {}
      });
    } catch (error) {
      capturedError = error;
    }

    assertEqual(isResponsesContinuationMissError(capturedError), true, 'structured HTTP APIError classifies');
    assertEqual(capturedError.previousResponseId, 'resp_http_missing', 'structured HTTP response id');
    assertEqual(capturedError.reason, 'response-not-found', 'structured HTTP miss retains its classification');
    assertEqual(capturedError.message, 'Responses API could not find previous_response_id.', 'structured HTTP message is fixed');
    assertEqual(requestCount, 1, 'structured HTTP miss is not retried by the client');
  } finally {
    server.close();
  }
}

async function runFunctionCallArgumentsDoneSmokeTest(streamResponseText) {
  const server = createServer(async (request, response) => {
    for await (const _chunk of request) {
      // Consume the request before sending the deterministic event sequence.
    }

    response.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive'
    });
    const send = (event) => response.write(`data: ${JSON.stringify(event)}\n\n`);
    send({ type: 'response.output_text.delta', delta: 'Before tool.' });
    send({
      type: 'response.output_item.added',
      output_index: 1,
      sequence_number: 2,
      item: {
        id: 'fc_1',
        type: 'function_call',
        call_id: 'call_1',
        name: 'read_pull_request',
        arguments: ''
      }
    });
    send({
      type: 'response.function_call_arguments.delta',
      item_id: 'fc_1',
      output_index: 1,
      sequence_number: 3,
      delta: '{"number":'
    });
    send({
      type: 'response.function_call_arguments.done',
      item_id: 'fc_1',
      output_index: 1,
      sequence_number: 4,
      name: '',
      arguments: '{"number":10}'
    });
    send({ type: 'response.output_text.delta', delta: 'After tool.' });
    send({
      type: 'response.output_item.done',
      output_index: 1,
      sequence_number: 6,
      item: {
        id: 'fc_1',
        type: 'function_call',
        call_id: 'call_1',
        name: 'read_pull_request',
        arguments: '{"number":10}'
      }
    });
    send({ type: 'response.completed', response: { id: 'resp_function_call', status: 'completed' } });
    response.write('data: [DONE]\n\n');
    response.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    const progress = [];

    await streamResponseText({
      baseURL: `http://127.0.0.1:${address.port}/backend-api/codex/responses`,
      apiKey: 'test-api-key',
      headers: createHeaders(),
      transport: 'http',
      omitMaxOutputTokens: true,
      model: 'gpt-5.5',
      instructions: 'Smoke test instructions',
      input: [{ role: 'user', content: 'Read the current pull request.' }],
      maxOutputTokens: 32,
      token: createCancellationToken(),
      onTextDelta: (text) => progress.push({ type: 'text', text }),
      onToolCallAdded: (callId, name) => progress.push({ type: 'tool-added', callId, name }),
      onToolCallArgumentsDelta: (callId, name) => progress.push({ type: 'tool-arguments-delta', callId, name }),
      onToolCallArgumentsDone: (callId, name) => progress.push({ type: 'tool-arguments-done', callId, name }),
      onToolCall: ({ callId, name, input }) => progress.push({ type: 'tool', callId, name, input })
    });

    assertEqual(JSON.stringify(progress), JSON.stringify([
      { type: 'text', text: 'Before tool.' },
      { type: 'tool-added', callId: 'call_1', name: 'read_pull_request' },
      { type: 'tool-arguments-delta', callId: 'call_1', name: 'read_pull_request' },
      { type: 'tool-arguments-done', callId: 'call_1', name: 'read_pull_request' },
      { type: 'tool', callId: 'call_1', name: 'read_pull_request', input: { number: 10 } },
      { type: 'text', text: 'After tool.' }
    ]), 'complete function call is reported before later stream content without duplication');
  } finally {
    server.close();
  }
}

async function runAutoFallbackSmokeTest(streamResponseText) {
  let capturedRequest;
  let fallbackEvent;
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST') {
      response.writeHead(426, { connection: 'close' });
      response.end('WebSocket upgrade not supported by this test server.');
      return;
    }

    const chunks = [];
    for await (const chunk of request) {
      chunks.push(chunk);
    }

    capturedRequest = {
      method: request.method,
      url: request.url,
      authorization: request.headers.authorization,
      userAgent: request.headers['user-agent'],
      accountId: request.headers['chatgpt-account-id'],
      body: JSON.parse(Buffer.concat(chunks).toString('utf8'))
    };

    writeSseResponse(response, ['fallback', ' path']);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    const deltas = [];

    await streamResponseText({
      baseURL: `http://127.0.0.1:${address.port}/backend-api/codex/responses`,
      apiKey: 'test-api-key',
      headers: createHeaders(),
      transport: 'auto',
      omitMaxOutputTokens: true,
      model: 'gpt-5.5',
      instructions: 'Smoke test instructions',
      input: [{ role: 'user', content: 'Ping' }],
      maxOutputTokens: 32,
      token: createCancellationToken(),
      onTextDelta: (text) => deltas.push(text),
      onTransportFallback: (event) => {
        fallbackEvent = event;
      }
    });

    assertHttpRequest(capturedRequest, '/backend-api/codex/responses');
    assertEqual(deltas.join(''), 'fallback path', 'auto fallback streamed text');
    assertEqual(fallbackEvent?.from, 'websocket', 'fallback from transport');
    assertEqual(fallbackEvent?.to, 'http', 'fallback to transport');
  } finally {
    server.close();
  }
}

async function runManagedAutoFallbackVisibilitySmokeTest(streamResponseText) {
  let httpRequestCount = 0;
  const fallbackEvents = [];
  const server = createServer(async (request, response) => {
    httpRequestCount += 1;
    for await (const _chunk of request) {
      // Consume the request before sending the fallback response.
    }
    writeSseResponse(response, ['http fallback']);
  });
  const webSocketServer = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit('connection', webSocket, request);
    });
  });

  webSocketServer.on('connection', (webSocket, request) => {
    const sessionId = request.headers['session-id'];
    webSocket.once('message', () => {
      if (sessionId === 'managed-pre-visible') {
        webSocket.close(1011, 'WebSocket connection closed before output');
        return;
      }

      const responseId = sessionId === 'managed-text-visible' ? 'resp_visible_text' : 'resp_visible_tool';
      webSocket.send(JSON.stringify({
        type: 'response.created',
        response: { id: responseId, status: 'in_progress' }
      }));

      if (sessionId === 'managed-text-visible') {
        webSocket.send(JSON.stringify({ type: 'response.output_text.delta', delta: 'visible text' }));
        webSocket.close(1011, 'WebSocket closed after visible text');
        return;
      }

      webSocket.send(JSON.stringify({
        type: 'response.output_item.added',
        output_index: 0,
        sequence_number: 1,
        item: {
          id: 'fc_visible',
          type: 'function_call',
          call_id: 'call_visible',
          name: 'read_pull_request',
          arguments: ''
        }
      }));
      webSocket.send(JSON.stringify({
        type: 'response.function_call_arguments.done',
        item_id: 'fc_visible',
        output_index: 0,
        sequence_number: 2,
        name: '',
        arguments: '{"number":10}'
      }));
      webSocket.close(1011, 'WebSocket closed after visible tool call');
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    const baseURL = `http://127.0.0.1:${address.port}/backend-api/codex/responses`;
    const requestOptions = (sessionId, callbacks) => ({
      baseURL,
      apiKey: 'test-api-key',
      headers: createHeaders(),
      transport: 'auto',
      compatibilityProfile: { enabled: true, endpointKey: baseURL },
      authIdentity: 'codexAuth:acct-test',
      identity: {
        installationId: '11111111-1111-4111-8111-111111111111',
        sessionId,
        threadId: `${sessionId}-thread`,
        turnId: `${sessionId}-turn`,
        windowId: '55555555-5555-4555-8555-555555555555'
      },
      extensionVersion: '1.2.3',
      websocketPrewarm: 'disabled',
      requestCompression: 'disabled',
      omitMaxOutputTokens: true,
      model: 'gpt-5.5',
      instructions: 'Smoke test instructions',
      input: [{ role: 'user', content: 'Ping' }],
      maxOutputTokens: 32,
      token: createCancellationToken(),
      onTransportFallback: (event) => fallbackEvents.push(event),
      ...callbacks
    });

    const preVisibleDeltas = [];
    await streamResponseText(requestOptions('managed-pre-visible', {
      onTextDelta: (text) => preVisibleDeltas.push(text)
    }));

    const textDeltas = [];
    let textError;
    try {
      await streamResponseText(requestOptions('managed-text-visible', {
        onTextDelta: (text) => textDeltas.push(text)
      }));
    } catch (error) {
      textError = error;
    }

    const toolCalls = [];
    let toolError;
    try {
      await streamResponseText(requestOptions('managed-tool-visible', {
        onTextDelta() {},
        onToolCall: ({ callId, name, input }) => toolCalls.push({ callId, name, input })
      }));
    } catch (error) {
      toolError = error;
    }

    assertEqual(preVisibleDeltas.join(''), 'http fallback', 'managed pre-visible failure falls back to HTTP');
    assertEqual(textDeltas.join(''), 'visible text', 'managed visible text is emitted once');
    assertEqual(JSON.stringify(toolCalls), JSON.stringify([{
      callId: 'call_visible',
      name: 'read_pull_request',
      input: { number: 10 }
    }]), 'managed visible tool call is emitted once');
    assertEqual(textError instanceof Error, true, 'managed failure after visible text surfaces');
    assertEqual(toolError instanceof Error, true, 'managed failure after visible tool call surfaces');
    assertEqual(httpRequestCount, 1, 'only pre-visible managed failure uses HTTP fallback');
    assertEqual(fallbackEvents.length, 1, 'only pre-visible managed failure reports fallback');
  } finally {
    webSocketServer.close();
    server.close();
  }
}

async function runConcurrentCooldownRecoverySmokeTest(streamResponseText) {
  let httpCount = 0;
  let upgradeCount = 0;
  let frameCount = 0;
  let firstFrameResolve;
  let bothStartedResolve;
  const firstFrame = new Promise((resolve) => { firstFrameResolve = resolve; });
  const bothStarted = new Promise((resolve) => { bothStartedResolve = resolve; });
  const server = createServer(async (request, response) => {
    httpCount++;
    for await (const _chunk of request) {}
    writeSseResponse(response, ['fallback']);
  });
  const wsServer = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    upgradeCount++;
    wsServer.handleUpgrade(request, socket, head, (ws) => wsServer.emit('connection', ws));
  });
  let recoverySocket;
  wsServer.on('connection', (ws) => {
    if (upgradeCount === 1) {
      ws.once('message', () => ws.close(1011, 'WebSocket connection closed before output'));
      return;
    }
    recoverySocket = ws;
    ws.on('message', () => {
      frameCount++;
      if (frameCount === 1) {
        firstFrameResolve();
      } else {
        ws.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_second', status: 'completed' } }));
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const originalNow = Date.now;
  const started = originalNow();
  try {
    const baseURL = `http://127.0.0.1:${server.address().port}/backend-api/codex/responses`;
    let requestStarts = 0;
    const options = {
      baseURL, apiKey: 'test-api-key', headers: createHeaders(), transport: 'auto',
      compatibilityProfile: { enabled: true, endpointKey: baseURL }, authIdentity: 'test-concurrent',
      identity: { installationId: 'installation', sessionId: 'cooldown-concurrent', threadId: 'thread', turnId: 'turn', windowId: 'window' },
      extensionVersion: '1.2.3', websocketPrewarm: 'disabled', requestCompression: 'disabled',
      omitMaxOutputTokens: true, model: 'gpt-5.5', instructions: 'test',
      input: [{ role: 'user', content: 'Ping' }], maxOutputTokens: 32,
      token: createCancellationToken(), onTextDelta() {},
      onWebSocketSession() { if (++requestStarts === 2) bothStartedResolve(); }
    };
    Date.now = () => started;
    await streamResponseText(options);
    assertEqual(httpCount, 1, 'initial connection failure uses HTTP');
    Date.now = () => started + 30_000;
    await Promise.all([streamResponseText(options), streamResponseText(options)]);
    assertEqual(upgradeCount, 1, 'concurrent cooldown requests do not retry websocket');
    assertEqual(httpCount, 3, 'cooldown requests use HTTP');
    Date.now = () => started + 60_001;
    requestStarts = 0;
    const requests = [streamResponseText(options), streamResponseText(options)];
    await Promise.all([bothStarted, firstFrame]);
    await new Promise((resolve) => setImmediate(resolve));
    assertEqual(upgradeCount, 2, 'same-thread recovery uses one connection');
    assertEqual(frameCount, 1, 'second response waits while first is active');
    recoverySocket.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_first', status: 'completed' } }));
    await Promise.all(requests);
    assertEqual(frameCount, 2, 'both concurrent requests complete');
    assertEqual(httpCount, 3, 'recovered requests do not fall back');
  } finally {
    Date.now = originalNow;
    disposeReusableResponsesWebSockets();
    for (const ws of wsServer.clients) ws.terminate();
    wsServer.close();
    server.close();
  }
}

async function runCrossThreadCooldownRecoverySmokeTest(streamResponseText) {
  let httpCount = 0;
  let upgrades = 0;
  const pending = new Map();
  const server = createServer(async (request, response) => {
    httpCount++;
    for await (const _chunk of request) {}
    writeSseResponse(response, ['fallback']);
  });
  const wsServer = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    upgrades++;
    wsServer.handleUpgrade(request, socket, head, (ws) => wsServer.emit('connection', ws, request));
  });
  wsServer.on('connection', (ws, request) => {
    ws.once('message', () => {
      const thread = request.headers['thread-id'];
      if (thread === 'seed') {
        ws.close(1011, 'WebSocket connection closed before output');
        return;
      }
      pending.set(thread, ws);
      if (pending.size === 2) {
        pending.get('bad').close(1011, 'WebSocket connection closed before output');
        pending.get('good').send(JSON.stringify({ type: 'response.output_text.delta', delta: 'good' }));
        pending.get('good').send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_good', status: 'completed' } }));
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const originalNow = Date.now;
  const started = originalNow();
  try {
    const baseURL = `http://127.0.0.1:${server.address().port}/backend-api/codex/responses`;
    const options = (threadId, onTextDelta) => ({
      baseURL, apiKey: 'test-api-key', headers: createHeaders(), transport: 'auto',
      compatibilityProfile: { enabled: true, endpointKey: baseURL }, authIdentity: 'cross-thread-test',
      identity: { installationId: 'installation', sessionId: 'cross-thread', threadId, turnId: 'turn', windowId: 'window' },
      extensionVersion: '1.2.3', websocketPrewarm: 'disabled', requestCompression: 'disabled',
      omitMaxOutputTokens: true, model: 'gpt-5.5', instructions: 'test',
      input: [{ role: 'user', content: 'Ping' }], maxOutputTokens: 32,
      token: createCancellationToken(), onTextDelta
    });
    Date.now = () => started;
    await streamResponseText(options('seed', () => {}));
    assertEqual(httpCount, 1, 'seed enters HTTP fallback');
    Date.now = () => started + 60_001;
    const good = [];
    const bad = [];
    await Promise.all([
      streamResponseText(options('good', (text) => good.push(text))),
      streamResponseText(options('bad', (text) => bad.push(text)))
    ]);
    assertEqual(upgrades, 3, 'different threads concurrently open separate recovery sockets');
    assertEqual(good.join(''), 'good', 'successful thread is not cancelled by another thread failure');
    assertEqual(bad.join(''), 'fallback', 'failed recovery falls back once');
    assertEqual(httpCount, 2, 'only failed attempts use HTTP');
    await streamResponseText(options('later', () => {}));
    assertEqual(upgrades, 3, 'failed recovery restores session cooldown');
    assertEqual(httpCount, 3, 'later request uses cooldown HTTP');
  } finally {
    Date.now = originalNow;
    disposeReusableResponsesWebSockets();
    for (const ws of wsServer.clients) ws.terminate();
    wsServer.close();
    server.close();
  }
}

async function runAutoModelNotFoundDoesNotFallbackSmokeTest(streamResponseText) {
  let httpRequestCount = 0;
  let upgradeCount = 0;
  let fallbackEvent;
  const server = createServer((request, response) => {
    httpRequestCount += 1;
    response.writeHead(500, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: { message: 'HTTP fallback must not run.' } }));
  });
  const webSocketServer = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    upgradeCount += 1;
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit('connection', webSocket, request);
    });
  });

  webSocketServer.on('connection', (webSocket) => {
    webSocket.once('message', () => {
      webSocket.send(JSON.stringify({
        type: 'response.failed',
        response: {
          id: 'resp_missing_model',
          status: 'failed',
          error: {
            code: 'model_not_found',
            message: 'Model not found gpt-5.5'
          }
        }
      }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    let capturedError;

    try {
      await streamResponseText({
        baseURL: `http://127.0.0.1:${address.port}/backend-api/codex/responses`,
        apiKey: 'test-api-key',
        headers: createHeaders(),
        transport: 'auto',
        omitMaxOutputTokens: true,
        model: 'gpt-5.5',
        instructions: 'Smoke test instructions',
        input: [{ role: 'user', content: 'Ping' }],
        maxOutputTokens: 32,
        token: createCancellationToken(),
        onTextDelta() {},
        onTransportFallback: (event) => {
          fallbackEvent = event;
        }
      });
    } catch (error) {
      capturedError = error;
    }

    assertEqual(capturedError?.message, 'Model not found gpt-5.5', 'requested model rejection surfaces directly');
    assertEqual(upgradeCount, 1, 'requested model rejection uses one WebSocket attempt');
    assertEqual(httpRequestCount, 0, 'requested model rejection does not fall back to HTTP');
    assertEqual(fallbackEvent, undefined, 'requested model rejection does not report transport fallback');
  } finally {
    webSocketServer.close();
    server.close();
  }
}

async function runWebSocketTransportSmokeTest(streamResponseText) {
  let capturedUpgrade;
  let capturedClientEvent;
  let sessionEvent;
  const server = createServer();
  const webSocketServer = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    capturedUpgrade = {
      url: request.url,
      authorization: request.headers.authorization,
      userAgent: request.headers['user-agent'],
      accountId: request.headers['chatgpt-account-id']
    };

    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit('connection', webSocket, request);
    });
  });

  webSocketServer.on('connection', (webSocket) => {
    webSocket.once('message', (data) => {
      capturedClientEvent = JSON.parse(data.toString('utf8'));
      webSocket.send(JSON.stringify({ type: 'response.created', response: { id: 'resp_ws', status: 'in_progress' } }));
      webSocket.send(JSON.stringify({
        type: 'response.reasoning_text.delta',
        item_id: 'rs_ws',
        output_index: 0,
        content_index: 0,
        delta: 'Planning',
        sequence_number: 1
      }));
      webSocket.send(JSON.stringify({ type: 'response.output_text.delta', delta: 'hello' }));
      webSocket.send(JSON.stringify({ type: 'response.output_text.delta', delta: ' websocket' }));
      webSocket.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_ws', status: 'completed' } }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    const deltas = [];
    const reasoningDeltas = [];

    await streamResponseText({
      baseURL: `http://127.0.0.1:${address.port}/backend-api/codex/responses`,
      apiKey: 'test-api-key',
      headers: createHeaders(),
      transport: 'websocket',
      omitMaxOutputTokens: true,
      model: 'gpt-5.5',
      instructions: 'Smoke test instructions',
      input: [{ role: 'user', content: 'Ping' }],
      maxOutputTokens: 32,
      token: createCancellationToken(),
      onTextDelta: (text) => deltas.push(text),
      onReasoningDelta: (delta) => reasoningDeltas.push(delta),
      onWebSocketSession: (event) => {
        sessionEvent = event;
      }
    });

    assertEqual(capturedUpgrade.url, '/backend-api/codex/responses', 'WebSocket upgrade path');
    assertEqual(capturedUpgrade.authorization, 'Bearer test-api-key', 'WebSocket authorization header');
    assertEqual(capturedUpgrade.userAgent, 'local.codex-for-copilot/1.0.1 Codex-Extension', 'WebSocket user agent');
    assertEqual(capturedUpgrade.accountId, 'acct-test', 'WebSocket ChatGPT account id header');
    assertEqual(capturedClientEvent.type, 'response.create', 'WebSocket client event type');
    assertEqual(capturedClientEvent.model, 'gpt-5.5', 'WebSocket model');
    assertEqual(capturedClientEvent.instructions, 'Smoke test instructions', 'WebSocket instructions');
    assertEqual(capturedClientEvent.store, false, 'WebSocket store flag');
    assertEqual('stream' in capturedClientEvent, false, 'WebSocket stream flag omitted');
    assertEqual('max_output_tokens' in capturedClientEvent, false, 'WebSocket max output tokens omitted for Codex account auth');
    assertEqual(JSON.stringify(capturedClientEvent.input), JSON.stringify([{ role: 'user', content: 'Ping' }]), 'WebSocket input');
    assertEqual(deltas.join(''), 'hello websocket', 'WebSocket streamed text');
    assertEqual(JSON.stringify(reasoningDeltas), JSON.stringify([{
      source: 'reasoning-text',
      text: 'Planning',
      itemId: 'rs_ws',
      partIndex: 0,
      outputIndex: 0
    }]), 'WebSocket reasoning item identity');
    assertEqual(sessionEvent?.reused, false, 'WebSocket initial session reuse state');
  } finally {
    webSocketServer.close();
    server.close();
  }
}

async function runWebSocketLowercaseNoProxySmokeTest(streamResponseText, shouldBypassProxy) {
  const server = createServer();
  const webSocketServer = new WebSocketServer({ noServer: true });
  const environment = captureEnvironment(['NO_PROXY', 'no_proxy', 'HTTPS_PROXY']);

  server.on('upgrade', (request, socket, head) => {
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit('connection', webSocket, request);
    });
  });

  webSocketServer.on('connection', (webSocket) => {
    webSocket.once('message', () => {
      webSocket.send(JSON.stringify({ type: 'response.created', response: { id: 'resp_no_proxy', status: 'in_progress' } }));
      webSocket.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_no_proxy', status: 'completed' } }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    process.env.NO_PROXY = 'example.invalid';
    process.env.no_proxy = '127.0.0.1';
    process.env.HTTPS_PROXY = 'http://127.0.0.1:1';
    const address = server.address();

    assertEqual(
      shouldBypassProxy(`http://127.0.0.1:${address.port}/backend-api/codex/responses`, {
        NO_PROXY: 'example.invalid',
        no_proxy: '127.0.0.1'
      }),
      true,
      'lowercase no_proxy bypasses proxy when NO_PROXY is also set'
    );
    for (const noProxy of ['2001:db8::1', '[2001:db8::1]', '[2001:db8::1]:443', 'http://[2001:db8::1]:443']) {
      assertEqual(
        shouldBypassProxy('http://[2001:db8::1]:8080/backend-api/codex/responses', { NO_PROXY: noProxy }),
        true,
        `IPv6 no_proxy form ${noProxy}`
      );
    }
    assertEqual(
      shouldBypassProxy('http://[::1]:8080/backend-api/codex/responses', {}),
      true,
      'IPv6 loopback bypasses proxy by default'
    );
    assertEqual(
      shouldBypassProxy('http://[2001:db8::1]:8080/backend-api/codex/responses', { NO_PROXY: '[2001:db8::2]' }),
      false,
      'different IPv6 no_proxy host does not bypass'
    );
    assertEqual(
      shouldBypassProxy('http://[::1]:8080/backend-api/codex/responses', { NO_PROXY: '[::2]' }),
      true,
      'IPv6 loopback bypasses proxy even when no_proxy lists other hosts'
    );
    assertEqual(
      shouldBypassProxy('http://127.0.0.1:8080/backend-api/codex/responses', { NO_PROXY: 'example.invalid' }),
      true,
      'IPv4 loopback bypasses proxy even when no_proxy lists other hosts'
    );
    for (const noProxy of ['[2001:db8::1]junk', '[2001:db8::1]:invalid', '[2001:db8::1]:65536']) {
      assertEqual(
        shouldBypassProxy('http://[2001:db8::1]:8080/backend-api/codex/responses', { NO_PROXY: noProxy }),
        false,
        `malformed bracketed no_proxy form ${noProxy}`
      );
    }
    assertEqual(
      shouldBypassProxy('https://example.com', { NO_PROXY: '[example.com]' }),
      false,
      'bracketed DNS name does not bypass proxy'
    );

    await streamResponseText({
      baseURL: `http://127.0.0.1:${address.port}/backend-api/codex/responses`,
      apiKey: 'test-api-key',
      headers: createHeaders(),
      transport: 'websocket',
      omitMaxOutputTokens: true,
      model: 'gpt-5.5',
      instructions: 'Smoke test instructions',
      input: [{ role: 'user', content: 'Ping' }],
      maxOutputTokens: 32,
      token: createCancellationToken(),
      onTextDelta() {}
    });
  } finally {
    restoreEnvironment(environment);
    webSocketServer.close();
    server.close();
  }
}

async function runWebSocketContinuationSmokeTest(streamResponseText) {
  let capturedClientEvent;
  const server = createServer();
  const webSocketServer = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit('connection', webSocket, request);
    });
  });

  webSocketServer.on('connection', (webSocket) => {
    webSocket.once('message', (data) => {
      capturedClientEvent = JSON.parse(data.toString('utf8'));
      webSocket.send(JSON.stringify({ type: 'response.created', response: { id: 'resp_ws_cont', status: 'in_progress' } }));
      webSocket.send(JSON.stringify({ type: 'response.output_text.delta', delta: 'continued' }));
      webSocket.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_ws_cont', status: 'completed' } }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    const deltas = [];

    await streamResponseText({
      baseURL: `http://127.0.0.1:${address.port}/backend-api/codex/responses`,
      apiKey: 'test-api-key',
      headers: createHeaders(),
      transport: 'websocket',
      previousResponseId: 'resp_previous',
      enablePromptCacheKey: true,
      identity: {
        installationId: '11111111-1111-4111-8111-111111111111',
        sessionId: '22222222-2222-4222-8222-222222222222',
        threadId: '33333333-3333-4333-8333-333333333333',
        turnId: '44444444-4444-4444-8444-444444444444',
        windowId: '55555555-5555-4555-8555-555555555555'
      },
      omitMaxOutputTokens: true,
      model: 'gpt-5.5',
      instructions: 'Smoke test instructions',
      input: [{ role: 'user', content: 'Only the delta' }],
      maxOutputTokens: 32,
      token: createCancellationToken(),
      onTextDelta: (text) => deltas.push(text)
    });

    assertEqual(capturedClientEvent.type, 'response.create', 'continuation client event type');
    assertEqual(capturedClientEvent.previous_response_id, 'resp_previous', 'continuation previous response id');
    assertEqual(capturedClientEvent.prompt_cache_key, '33333333-3333-4333-8333-333333333333', 'proxy WS sends opt-in thread cache key');
    assertEqual('client_metadata' in capturedClientEvent, false, 'proxy cache key does not enable Codex metadata');
    assertEqual(JSON.stringify(capturedClientEvent.input), JSON.stringify([{ role: 'user', content: 'Only the delta' }]), 'continuation delta input');
    assertEqual(deltas.join(''), 'continued', 'continuation streamed text');
  } finally {
    webSocketServer.close();
    server.close();
  }
}

async function runWebSocketContinuationMissSmokeTest(streamResponseText, isResponsesContinuationMissError) {
  let httpRequestCount = 0;
  const fallbackEvents = [];
  const server = createServer(async (request, response) => {
    httpRequestCount += 1;
    for await (const _chunk of request) {
      // Consume any unexpected fallback request before failing the test path.
    }
    response.writeHead(500, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: { message: 'HTTP fallback must not run.' } }));
  });
  const webSocketServer = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit('connection', webSocket, request);
    });
  });

  webSocketServer.on('connection', (webSocket) => {
    webSocket.once('message', () => {
      webSocket.send(JSON.stringify({
        type: 'error',
        error: {
          type: 'invalid_request_error',
          message: 'Invalid `previous_response_id`.'
        },
        status: 400
      }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    let capturedError;

    try {
      await streamResponseText({
        baseURL: `http://127.0.0.1:${address.port}/backend-api/codex/responses`,
        apiKey: 'test-api-key',
        headers: createHeaders(),
        transport: 'auto',
        previousResponseId: 'resp_missing',
        omitMaxOutputTokens: true,
        model: 'gpt-5.5',
        instructions: 'Smoke test instructions',
        input: [{ role: 'user', content: 'Continue.' }],
        maxOutputTokens: 32,
        token: createCancellationToken(),
        onTextDelta() {},
        onTransportFallback: (event) => fallbackEvents.push(event)
      });
    } catch (error) {
      capturedError = error;
    }

    assertEqual(isResponsesContinuationMissError(capturedError), true, 'continuation miss classification');
    assertEqual(capturedError.previousResponseId, 'resp_missing', 'continuation miss response id');
    assertEqual(capturedError.cause?.error?.type, 'error', 'continuation miss retains actual SDK WebSocket wrapper');
    assertEqual(httpRequestCount, 0, 'structured WebSocket API miss never falls back to HTTP');
    assertEqual(fallbackEvents.length, 0, 'structured WebSocket API miss reports no fallback');
  } finally {
    webSocketServer.close();
    server.close();
  }
}

async function runManagedWebSocketContinuationMissSmokeTest(streamResponseText, isResponsesContinuationMissError) {
  let httpRequestCount = 0;
  const fallbackEvents = [];
  const server = createServer(async (request, response) => {
    httpRequestCount += 1;
    for await (const _chunk of request) {
      // Consume any unexpected fallback request before failing the test path.
    }
    response.writeHead(500, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: { message: 'Managed HTTP fallback must not run.' } }));
  });
  const webSocketServer = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit('connection', webSocket, request);
    });
  });

  webSocketServer.on('connection', (webSocket, request) => {
    webSocket.once('message', () => {
      if (request.headers['session-id'] === 'managed-error-event') {
        webSocket.send(JSON.stringify({
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'Invalid `previous_response_id`.'
          },
          status: 400
        }));
        return;
      }

      webSocket.send(JSON.stringify({
        type: 'response.failed',
        response: {
          id: 'resp_managed_missing',
          status: 'failed',
          error: {
            type: 'invalid_request_error',
            message: JSON.stringify({
              error: {
                code: 'previous_response_not_found',
                param: 'previous_response_id'
              }
            })
          }
        }
      }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    const baseURL = `http://127.0.0.1:${address.port}/backend-api/codex/responses`;
    const runManagedRequest = async (sessionId, previousResponseId) => {
      try {
        await streamResponseText({
          baseURL,
          apiKey: 'test-api-key',
          headers: createHeaders(),
          transport: 'auto',
          compatibilityProfile: { enabled: true, endpointKey: baseURL },
          authIdentity: 'codexAuth:acct-test',
          identity: {
            installationId: '11111111-1111-4111-8111-111111111111',
            sessionId,
            threadId: `${sessionId}-thread`,
            turnId: `${sessionId}-turn`,
            windowId: '55555555-5555-4555-8555-555555555555'
          },
          websocketPrewarm: 'disabled',
          requestCompression: 'disabled',
          previousResponseId,
          omitMaxOutputTokens: true,
          model: 'gpt-5.5',
          instructions: 'Smoke test instructions',
          input: [{ role: 'user', content: 'Continue managed session.' }],
          maxOutputTokens: 32,
          token: createCancellationToken(),
          onTextDelta() {},
          onTransportFallback: (event) => fallbackEvents.push(event)
        });
      } catch (error) {
        return error;
      }
      return undefined;
    };

    const managedErrorEvent = await runManagedRequest('managed-error-event', 'resp_managed_error_previous');
    const managedFailedEvent = await runManagedRequest('managed-failed-event', 'resp_managed_failed_previous');

    assertEqual(isResponsesContinuationMissError(managedErrorEvent), true, 'managed WebSocket error miss classification');
    assertEqual(managedErrorEvent.previousResponseId, 'resp_managed_error_previous', 'managed WebSocket error response id');
    assertEqual(isResponsesContinuationMissError(managedFailedEvent), true, 'managed response.failed miss classification');
    assertEqual(managedFailedEvent.previousResponseId, 'resp_managed_failed_previous', 'managed response.failed response id');
    assertEqual(httpRequestCount, 0, 'managed structured API misses never fall back to HTTP');
    assertEqual(fallbackEvents.length, 0, 'managed structured API misses report no fallback');
  } finally {
    webSocketServer.close();
    server.close();
  }
}

async function runManagedWebSocketPrewarmContinuationMissSmokeTest(streamResponseText) {
  let httpRequestCount = 0;
  let connectionCount = 0;
  const frames = [];
  const fallbackEvents = [];
  const transportMetrics = [];
  const failures = [];
  const server = createServer(async (request, response) => {
    httpRequestCount += 1;
    for await (const _chunk of request) {
      // Consume any unexpected HTTP fallback request before failing the test path.
    }
    response.writeHead(500, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: { message: 'Prewarm continuation recovery must not fall back to HTTP.' } }));
  });
  const webSocketServer = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit('connection', webSocket, request);
    });
  });

  webSocketServer.on('connection', (webSocket) => {
    connectionCount += 1;
    webSocket.on('message', (data) => {
      const frame = JSON.parse(data.toString('utf8'));
      frames.push(frame);
      if (frames.length === 1) {
        webSocket.send(JSON.stringify({ type: 'response.created', response: { id: 'resp_stale_prewarm', status: 'in_progress' } }));
        webSocket.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_stale_prewarm', status: 'completed' } }));
        return;
      }
      if (frames.length === 2) {
        webSocket.send(JSON.stringify({
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'Invalid `previous_response_id`.'
          },
          status: 400
        }));
        return;
      }
      if (frames.length === 3) {
        webSocket.send(JSON.stringify({ type: 'response.output_text.delta', delta: 'prewarm recovery succeeded' }));
        webSocket.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_after_stale_prewarm', status: 'completed' } }));
        return;
      }
      webSocket.send(JSON.stringify({
        type: 'response.failed',
        response: { id: 'resp_prewarm_extra', status: 'failed', error: { message: 'Unexpected extra prewarm recovery request.' } }
      }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    const baseURL = `http://127.0.0.1:${address.port}/backend-api/codex/responses`;
    const deltas = [];
    await streamResponseText({
      baseURL,
      apiKey: 'test-api-key',
      headers: createHeaders(),
      transport: 'auto',
      compatibilityProfile: { enabled: true, endpointKey: baseURL },
      authIdentity: 'codexAuth:acct-test',
      identity: {
        installationId: '11111111-1111-4111-8111-111111111111',
        sessionId: 'managed-prewarm-miss',
        threadId: 'managed-prewarm-miss-thread',
        turnId: 'managed-prewarm-miss-turn',
        windowId: '55555555-5555-4555-8555-555555555555'
      },
      websocketPrewarm: 'enabled',
      requestCompression: 'disabled',
      omitMaxOutputTokens: true,
      model: 'gpt-5.5',
      instructions: 'Smoke test instructions',
      input: [{ role: 'user', content: 'Recover the stale prewarm continuation.' }],
      maxOutputTokens: 32,
      token: createCancellationToken(),
      onTextDelta: (delta) => deltas.push(delta),
      onResponseFailed: (message) => failures.push(message),
      onTransportFallback: (event) => fallbackEvents.push(event),
      onTransportMetrics: (metrics) => transportMetrics.push(metrics)
    });

    assertEqual(frames.length, 3, 'prewarm continuation miss sends one canonical retry');
    assertEqual(frames[0].generate, false, 'prewarm continuation miss starts with speculative request');
    assertEqual(frames[1].previous_response_id, 'resp_stale_prewarm', 'formal request uses prewarm response id');
    assertEqual(frames[1].input.length, 0, 'formal prewarm continuation sends incremental input');
    assertEqual('previous_response_id' in frames[2], false, 'prewarm recovery omits stale response id');
    assertEqual(
      JSON.stringify(frames[2].input),
      JSON.stringify([{ role: 'user', content: 'Recover the stale prewarm continuation.' }]),
      'prewarm recovery replays full input'
    );
    assertEqual(deltas.join(''), 'prewarm recovery succeeded', 'prewarm recovery emits successful output once');
    assertEqual(failures.length, 0, 'prewarm continuation retry suppresses failed-attempt callbacks');
    assertEqual(connectionCount, 2, 'prewarm recovery recreates the managed socket');
    assertEqual(httpRequestCount, 0, 'prewarm continuation miss never falls back to HTTP');
    assertEqual(fallbackEvents.length, 0, 'prewarm continuation miss reports no HTTP fallback');
    assertEqual(
      transportMetrics.some((metrics) => metrics.retryReason === 'websocket_prewarm_continuation_miss'),
      true,
      'prewarm continuation miss reports its retry reason'
    );
  } finally {
    webSocketServer.close();
    server.close();
  }
}

async function runManagedWebSocketPrewarmContinuationMissAfterVisibleOutputSmokeTest(streamResponseText) {
  let httpRequestCount = 0;
  let connectionCount = 0;
  const frames = [];
  const fallbackEvents = [];
  const transportMetrics = [];
  const server = createServer(async (request, response) => {
    httpRequestCount += 1;
    for await (const _chunk of request) {
      // Consume any unexpected HTTP fallback request before failing the test path.
    }
    response.writeHead(500, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: { message: 'Visible prewarm continuation miss must not fall back to HTTP.' } }));
  });
  const webSocketServer = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit('connection', webSocket, request);
    });
  });

  webSocketServer.on('connection', (webSocket) => {
    connectionCount += 1;
    webSocket.on('message', (data) => {
      const frame = JSON.parse(data.toString('utf8'));
      frames.push(frame);
      if (frames.length === 1) {
        webSocket.send(JSON.stringify({ type: 'response.created', response: { id: 'resp_visible_prewarm', status: 'in_progress' } }));
        webSocket.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_visible_prewarm', status: 'completed' } }));
        return;
      }
      if (frames.length === 2) {
        webSocket.send(JSON.stringify({
          type: 'response.output_item.done',
          output_index: 0,
          item: {
            id: 'ws_visible_prewarm',
            type: 'web_search_call',
            status: 'completed',
            action: { type: 'search', query: 'visible prewarm status' }
          }
        }));
        webSocket.send(JSON.stringify({
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'Invalid `previous_response_id`.'
          },
          status: 400
        }));
        return;
      }
      if (frames.length === 3) {
        webSocket.send(JSON.stringify({ type: 'response.output_text.delta', delta: 'next request succeeded' }));
        webSocket.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_after_visible_prewarm', status: 'completed' } }));
        return;
      }
      webSocket.send(JSON.stringify({
        type: 'response.failed',
        response: { id: 'resp_visible_prewarm_extra', status: 'failed', error: { message: 'Unexpected visible prewarm replay.' } }
      }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    const baseURL = `http://127.0.0.1:${address.port}/backend-api/codex/responses`;
    let providerVisibleOutput = false;
    let rawItemCount = 0;
    let capturedError;
    const createOptions = (turnId, input, onTextDelta) => ({
      baseURL,
      apiKey: 'test-api-key',
      headers: createHeaders(),
      transport: 'auto',
      compatibilityProfile: { enabled: true, endpointKey: baseURL },
      authIdentity: 'codexAuth:acct-test',
      identity: {
        installationId: '11111111-1111-4111-8111-111111111111',
        sessionId: 'managed-visible-prewarm-miss',
        threadId: 'managed-visible-prewarm-miss-thread',
        turnId,
        windowId: '55555555-5555-4555-8555-555555555555'
      },
      websocketPrewarm: 'enabled',
      requestCompression: 'disabled',
      omitMaxOutputTokens: true,
      model: 'gpt-5.5',
      instructions: 'Smoke test instructions',
      input,
      maxOutputTokens: 32,
      token: createCancellationToken(),
      hasProviderVisibleOutput: () => providerVisibleOutput,
      onRawResponseItem: () => {
        rawItemCount += 1;
        providerVisibleOutput = true;
      },
      onTextDelta,
      onTransportFallback: (event) => fallbackEvents.push(event),
      onTransportMetrics: (metrics) => transportMetrics.push(metrics)
    });

    try {
      await streamResponseText(createOptions(
        'managed-visible-prewarm-miss-turn',
        [{ role: 'user', content: 'Do not replay after visible output.' }],
        () => undefined
      ));
    } catch (error) {
      capturedError = error;
    }

    assertEqual(capturedError instanceof Error, true, 'visible prewarm continuation miss surfaces');
    assertEqual(capturedError.message, 'Responses API could not find previous_response_id.', 'visible prewarm miss uses canonical error');
    assertEqual(capturedError.cause?.message, 'Invalid `previous_response_id`.', 'visible prewarm miss retains backend cause');
    assertEqual(frames.length, 2, 'visible prewarm miss sends no immediate replay');
    assertEqual(connectionCount, 1, 'visible prewarm miss opens no recovery socket');
    assertEqual(rawItemCount, 1, 'visible prewarm output is reported once');
    assertEqual(
      transportMetrics.some((metrics) => metrics.retryReason === 'websocket_prewarm_continuation_miss'),
      false,
      'visible prewarm miss reports no retry'
    );

    providerVisibleOutput = false;
    const nextDeltas = [];
    await streamResponseText(createOptions(
      'managed-visible-prewarm-next-turn',
      [{ role: 'user', content: 'Start clean after the visible miss.' }],
      (delta) => nextDeltas.push(delta)
    ));

    assertEqual(frames.length, 3, 'next request sends one fresh full request');
    assertEqual(frames[2].generate, undefined, 'next request skips disabled prewarm');
    assertEqual('previous_response_id' in frames[2], false, 'next request sends no stale prewarm response id');
    assertEqual(
      JSON.stringify(frames[2].input),
      JSON.stringify([{ role: 'user', content: 'Start clean after the visible miss.' }]),
      'next request sends full input after visible prewarm miss'
    );
    assertEqual(nextDeltas.join(''), 'next request succeeded', 'next clean request reports successful output');
    assertEqual(connectionCount, 2, 'next request creates one fresh socket');
    assertEqual(httpRequestCount, 0, 'visible prewarm miss and next request never use HTTP');
    assertEqual(fallbackEvents.length, 0, 'visible prewarm miss reports no HTTP fallback');
  } finally {
    webSocketServer.close();
    server.close();
  }
}

async function runWebSocketFunctionCallContinuationIntegrityMissSmokeTest(streamResponseText, isResponsesContinuationMissError) {
  const server = createServer();
  const webSocketServer = new WebSocketServer({ noServer: true });
  const failures = [
    {
      previousResponseId: 'resp_missing_tool_call',
      message: 'No tool call found for function call output with call_id call_missing.',
      input: [{ type: 'function_call_output', call_id: 'call_missing', output: 'result' }]
    },
    {
      previousResponseId: 'resp_missing_tool_output',
      message: 'No tool output found for function call call_unanswered.',
      input: [{ role: 'user', content: 'Continue without the tool result.' }]
    }
  ];
  let connectionIndex = 0;

  server.on('upgrade', (request, socket, head) => {
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit('connection', webSocket, request);
    });
  });

  webSocketServer.on('connection', (webSocket) => {
    webSocket.once('message', () => {
      const failure = failures[connectionIndex++];
      webSocket.send(JSON.stringify({
        type: 'error',
        error: {
          type: 'invalid_request_error',
          message: failure.message,
          param: 'input'
        },
        status: 400
      }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    for (const failure of failures) {
      let capturedError;
      try {
        await streamResponseText({
          baseURL: `http://127.0.0.1:${address.port}/backend-api/codex/responses`,
          apiKey: 'test-api-key',
          headers: createHeaders(),
          transport: 'websocket',
          previousResponseId: failure.previousResponseId,
          omitMaxOutputTokens: true,
          model: 'gpt-5.5',
          instructions: 'Smoke test instructions',
          input: failure.input,
          maxOutputTokens: 32,
          token: createCancellationToken(),
          onTextDelta() {}
        });
      } catch (error) {
        capturedError = error;
      }

      assertEqual(isResponsesContinuationMissError(capturedError), true, `${failure.previousResponseId} integrity miss classification`);
      assertEqual(capturedError.previousResponseId, failure.previousResponseId, `${failure.previousResponseId} integrity miss response id`);
    }
    assertEqual(connectionIndex, failures.length, 'both inverse function-call integrity errors use WebSocket');
  } finally {
    webSocketServer.close();
    server.close();
  }
}

async function runWebSocketSequentialReuseSmokeTest(streamResponseText) {
  let upgradeCount = 0;
  let connectionCount = 0;
  const receivedEvents = [];
  const sessionEvents = [];
  const continuationMetrics = [];
  const server = createServer();
  const webSocketServer = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    upgradeCount += 1;
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit('connection', webSocket, request);
    });
  });

  webSocketServer.on('connection', (webSocket) => {
    connectionCount += 1;

    webSocket.on('message', (data) => {
      const event = JSON.parse(data.toString('utf8'));
      receivedEvents.push(event);

      if (receivedEvents.length === 1) {
        webSocket.send(JSON.stringify({ type: 'response.created', response: { id: 'resp_ws_reuse_1', status: 'in_progress' } }));
        webSocket.send(JSON.stringify({ type: 'response.output_text.delta', delta: 'first' }));
        webSocket.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_ws_reuse_1', status: 'completed' } }));
        return;
      }

      webSocket.send(JSON.stringify({ type: 'response.created', response: { id: 'resp_ws_reuse_2', status: 'in_progress' } }));
      webSocket.send(JSON.stringify({ type: 'response.output_text.delta', delta: ' second' }));
      webSocket.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_ws_reuse_2', status: 'completed' } }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    const firstDeltas = [];
    const secondDeltas = [];

    await streamResponseText({
      baseURL: `http://127.0.0.1:${address.port}/backend-api/codex/responses`,
      apiKey: 'test-api-key',
      headers: createHeaders(),
      transport: 'websocket',
      omitMaxOutputTokens: true,
      model: 'gpt-5.5',
      instructions: 'Smoke test instructions',
      input: [{ role: 'user', content: 'First turn' }],
      maxOutputTokens: 32,
      token: createCancellationToken(),
      onTextDelta: (text) => firstDeltas.push(text),
      onWebSocketSession: (event) => {
        sessionEvents.push(event);
      }
    });

    await streamResponseText({
      baseURL: `http://127.0.0.1:${address.port}/backend-api/codex/responses`,
      apiKey: 'test-api-key',
      headers: createHeaders(),
      transport: 'websocket',
      previousResponseId: 'resp_ws_reuse_1',
      allowToolOutputContinuation: true,
      omitMaxOutputTokens: true,
      model: 'gpt-5.5',
      instructions: 'Smoke test instructions',
      input: [{ type: 'function_call_output', call_id: 'call_ws_reuse', output: 'tool result' }],
      maxOutputTokens: 32,
      token: createCancellationToken(),
      onTextDelta: (text) => secondDeltas.push(text),
      onTransportMetrics: (metrics) => continuationMetrics.push(metrics),
      onWebSocketSession: (event) => {
        sessionEvents.push(event);
      }
    });

    assertEqual(upgradeCount, 1, 'sequential reuse upgrade count');
    assertEqual(connectionCount, 1, 'sequential reuse connection count');
    assertEqual(receivedEvents.length, 2, 'sequential reuse message count');
    assertEqual(receivedEvents[1].previous_response_id, 'resp_ws_reuse_1', 'sequential reuse previous response id');
    assertEqual(receivedEvents[1].input[0].type, 'function_call_output', 'sequential tool continuation sends only tool result');
    assertEqual(
      continuationMetrics.some((metrics) => metrics.previousResponseIdUsed === true && metrics.incrementalInputCount === 1),
      true,
      'generic WebSocket reports tool-output continuation before successful completion'
    );
    assertEqual(firstDeltas.join(''), 'first', 'sequential reuse first output');
    assertEqual(secondDeltas.join(''), ' second', 'sequential reuse second output');
    assertEqual(sessionEvents.length, 2, 'sequential reuse session event count');
    assertEqual(sessionEvents[0].reused, false, 'sequential reuse first session state');
    assertEqual(sessionEvents[1].reused, true, 'sequential reuse second session state');
  } finally {
    webSocketServer.close();
    server.close();
  }
}

async function runWebSocketConcurrentReuseIsolationSmokeTest(streamResponseText) {
  let upgradeCount = 0;
  let initialSocket;
  let releaseFirstContinuation = () => {};
  let resolveFirstContinuationStarted;
  const firstContinuationStarted = new Promise((resolve) => {
    resolveFirstContinuationStarted = resolve;
  });
  const connections = [];
  const receivedEvents = [];
  const sessionEvents = [];
  const server = createServer();
  const webSocketServer = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    upgradeCount += 1;
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit('connection', webSocket, request);
    });
  });

  webSocketServer.on('connection', (webSocket) => {
    connections.push(webSocket);

    webSocket.on('message', (data) => {
      const event = JSON.parse(data.toString('utf8'));
      const connectionIndex = connections.indexOf(webSocket);
      receivedEvents.push({ connectionIndex, event });

      if (!event.previous_response_id) {
        initialSocket = webSocket;
        webSocket.send(JSON.stringify({ type: 'response.created', response: { id: 'resp_ws_concurrent_base', status: 'in_progress' } }));
        webSocket.send(JSON.stringify({ type: 'response.output_text.delta', delta: 'base' }));
        webSocket.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_ws_concurrent_base', status: 'completed' } }));
        return;
      }

      const continuationCount = receivedEvents.filter((received) => received.event.previous_response_id).length;
      if (webSocket === initialSocket && continuationCount === 1) {
        webSocket.send(JSON.stringify({ type: 'response.created', response: { id: 'resp_ws_concurrent_first', status: 'in_progress' } }));
        webSocket.send(JSON.stringify({ type: 'response.output_text.delta', delta: 'first held' }));
        releaseFirstContinuation = () => {
          webSocket.send(JSON.stringify({ type: 'response.output_text.delta', delta: ' first released' }));
          webSocket.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_ws_concurrent_first', status: 'completed' } }));
          releaseFirstContinuation = () => {};
        };
        resolveFirstContinuationStarted();
        return;
      }

      webSocket.send(JSON.stringify({ type: 'response.created', response: { id: 'resp_ws_concurrent_second', status: 'in_progress' } }));
      webSocket.send(JSON.stringify({ type: 'response.output_text.delta', delta: 'second isolated' }));
      webSocket.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_ws_concurrent_second', status: 'completed' } }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  let firstContinuationPromise;
  let secondContinuationPromise;
  try {
    const address = server.address();
    const baseURL = `http://127.0.0.1:${address.port}/backend-api/codex/responses`;
    const baseDeltas = [];
    const firstDeltas = [];
    const secondDeltas = [];
    const requestOptions = (label, input, deltas, previousResponseId) => ({
      baseURL,
      apiKey: 'test-api-key',
      headers: createHeaders(),
      transport: 'websocket',
      ...(previousResponseId ? { previousResponseId } : {}),
      omitMaxOutputTokens: true,
      model: 'gpt-5.5',
      instructions: 'Smoke test instructions',
      input: [{ role: 'user', content: input }],
      maxOutputTokens: 32,
      token: createCancellationToken(),
      onTextDelta: (text) => deltas.push(text),
      onWebSocketSession: (event) => {
        sessionEvents.push({ label, reused: event.reused });
      }
    });

    await streamResponseText(requestOptions('base', 'Establish reusable session', baseDeltas));

    let firstContinuationSettled = false;
    firstContinuationPromise = streamResponseText(requestOptions(
      'first continuation',
      'Hold this continuation',
      firstDeltas,
      'resp_ws_concurrent_base'
    ));
    firstContinuationPromise.then(
      () => {
        firstContinuationSettled = true;
      },
      () => {
        firstContinuationSettled = true;
      }
    );
    await waitForPromise(firstContinuationStarted, 'first concurrent continuation');

    secondContinuationPromise = streamResponseText(requestOptions(
      'second continuation',
      'Run concurrently',
      secondDeltas,
      'resp_ws_concurrent_base'
    ));
    await waitForPromise(secondContinuationPromise, 'second concurrent continuation');

    assertEqual(firstContinuationSettled, false, 'first continuation remains open until released');
    assertEqual(baseDeltas.join(''), 'base', 'concurrent reuse base output');
    assertEqual(firstDeltas.join(''), 'first held', 'held continuation receives no concurrent delta');
    assertEqual(secondDeltas.join(''), 'second isolated', 'second continuation receives isolated output');
    assertEqual(upgradeCount, 2, 'concurrent reuse upgrade count');
    assertEqual(connections.length, 2, 'concurrent reuse connection count');
    assertEqual(connections[0] === connections[1], false, 'concurrent continuations use distinct sockets');

    releaseFirstContinuation();
    await waitForPromise(firstContinuationPromise, 'released first continuation');

    const continuationEvents = receivedEvents.filter((received) => received.event.previous_response_id);
    assertEqual(continuationEvents.length, 2, 'concurrent continuation message count');
    assertEqual(continuationEvents[0].connectionIndex, 0, 'first continuation uses reusable socket');
    assertEqual(continuationEvents[1].connectionIndex, 1, 'second continuation uses isolated socket');
    assertEqual(continuationEvents[0].event.previous_response_id, 'resp_ws_concurrent_base', 'first concurrent previous response id');
    assertEqual(continuationEvents[1].event.previous_response_id, 'resp_ws_concurrent_base', 'second concurrent previous response id');
    assertEqual(firstDeltas.join(''), 'first held first released', 'released continuation receives only its output');
    assertEqual(secondDeltas.join(''), 'second isolated', 'second continuation remains isolated after release');
    assertEqual(JSON.stringify(sessionEvents), JSON.stringify([
      { label: 'base', reused: false },
      { label: 'first continuation', reused: true },
      { label: 'second continuation', reused: false }
    ]), 'concurrent reuse session states');
  } finally {
    releaseFirstContinuation();
    for (const webSocket of connections) {
      webSocket.terminate();
    }
    const pendingRequests = [firstContinuationPromise, secondContinuationPromise].filter(Boolean);
    await Promise.allSettled(pendingRequests.map((request, index) => (
      waitForPromise(request, `concurrent cleanup request ${index + 1}`)
    )));
    webSocketServer.close();
    server.close();
  }
}

async function runChatGptCredentialEndpointGuardSmokeTest(streamResponseText, countInputTokens, preconnectCodexResponsesWebSocket) {
  const originalFetch = globalThis.fetch;
  const untrustedBaseURL = 'https://attacker.example/backend-api/codex/responses';
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    return new Response(JSON.stringify({ input_tokens: 7 }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    for (const transport of ['http', 'websocket', 'auto']) {
      let streamError;
      try {
        await streamResponseText({
          baseURL: untrustedBaseURL,
          apiKey: 'stored-chatgpt-token',
          credentialKind: 'codexAccessToken',
          headers: createHeaders(),
          transport,
          omitMaxOutputTokens: true,
          model: 'gpt-5.5',
          instructions: 'Smoke test instructions',
          input: [{ role: 'user', content: 'Ping' }],
          maxOutputTokens: 32,
          token: createCancellationToken(),
          onTextDelta() {}
        });
      } catch (error) {
        streamError = error;
      }
      assertEqual(String(streamError?.message).includes('ChatGPT credentials are only sent to https://chatgpt.com'), true, `${transport} stream refuses a stored ChatGPT token for a non-ChatGPT endpoint`);
    }

    let countError;
    try {
      await countInputTokens({ baseURL: untrustedBaseURL, apiKey: 'stored-chatgpt-token', credentialKind: 'codexAccessToken', model: 'gpt-5.5', input: 'Ping', token: createCancellationToken() });
    } catch (error) {
      countError = error;
    }
    assertEqual(countError?.name, 'ChatGptCredentialEndpointError', 'token counting refuses a stored ChatGPT token for a non-ChatGPT endpoint');

    const preconnected = preconnectCodexResponsesWebSocket({
      baseURL: untrustedBaseURL,
      apiKey: 'stored-chatgpt-token',
      credentialKind: 'codexAccessToken',
      headers: createHeaders(),
      compatibilityProfile: { enabled: true, endpointKey: untrustedBaseURL },
      authIdentity: 'identity'
    });
    assertEqual(preconnected, false, 'WebSocket preconnection refuses a stored ChatGPT token for a non-ChatGPT endpoint');
    assertEqual(requests, 0, 'no request reaches a non-ChatGPT endpoint with a ChatGPT token');

    const apiKeyCount = await countInputTokens({ baseURL: untrustedBaseURL, apiKey: 'sk-test', credentialKind: 'openaiApiKey', model: 'gpt-5.5', input: 'Ping', token: createCancellationToken() });
    assertEqual(apiKeyCount, 7, 'API keys still work with a custom endpoint');
    assertEqual(requests, 1, 'the API-key request is sent to the custom endpoint');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function createHeaders() {
  return {
    'User-Agent': 'local.codex-for-copilot/1.0.1 Codex-Extension',
    'ChatGPT-Account-ID': 'acct-test'
  };
}

function createCancellationToken() {
  return {
    isCancellationRequested: false,
    onCancellationRequested: () => ({ dispose() {} })
  };
}

function createMutableCancellationToken() {
  let canceled = false;
  const listeners = new Set();
  return {
    get isCancellationRequested() {
      return canceled;
    },
    onCancellationRequested(listener) {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
    cancel() {
      canceled = true;
      for (const listener of listeners) {
        listener();
      }
    }
  };
}

async function waitForPromise(promise, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out.`)), 5_000);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function captureEnvironment(names) {
  return Object.fromEntries(names.map((name) => [name, process.env[name]]));
}

function restoreEnvironment(values) {
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
}

function assertHttpRequest(capturedRequest, expectedUrl) {
  assertEqual(capturedRequest.method, 'POST', 'method');
  assertEqual(capturedRequest.url, expectedUrl, 'request path');
  assertEqual(capturedRequest.authorization, 'Bearer test-api-key', 'authorization header');
  assertEqual(capturedRequest.userAgent, 'local.codex-for-copilot/1.0.1 Codex-Extension', 'user agent');
  assertEqual(capturedRequest.accountId, 'acct-test', 'ChatGPT account id header');
  assertEqual(capturedRequest.body.model, 'gpt-5.5', 'model');
  assertEqual(capturedRequest.body.instructions, 'Smoke test instructions', 'top-level instructions');
  assertEqual(capturedRequest.body.store, false, 'store flag');
  assertEqual(capturedRequest.body.stream, true, 'stream flag');
  assertEqual('max_output_tokens' in capturedRequest.body, false, 'max output tokens omitted for Codex account auth');
  assertEqual(JSON.stringify(capturedRequest.body.input), JSON.stringify([{ role: 'user', content: 'Ping' }]), 'input');
}

function writeSseResponse(response, deltas) {
  response.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive'
  });

  for (const delta of deltas) {
    const event = typeof delta === 'string'
      ? { type: 'response.output_text.delta', delta }
      : delta;
    response.write(`data: ${JSON.stringify(event)}\n\n`);
  }

  response.write('data: {"type":"response.completed","response":{"id":"resp_mock","object":"response","status":"completed"}}\n\n');
  response.write('data: [DONE]\n\n');
  response.end();
}

function writeSseFailedResponse(response, code, message) {
  response.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive'
  });
  response.write(`data: ${JSON.stringify({
    type: 'response.failed',
    response: { id: 'resp_failed', status: 'failed', error: { code, message } }
  })}\n\n`);
  response.write('data: [DONE]\n\n');
  response.end();
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

async function runLimitClassificationSmokeTest(streamResponseText) {
  for (const mode of ['http-quota', 'http-stream-quota', 'websocket-quota', 'auto-quota', 'websocket-error-quota', 'http-unknown-429']) {
    let httpRequests = 0;
    let wsRequests = 0;
    let completed = 0;
    const server = createServer((_request, response) => {
      httpRequests += 1;
      if (mode === 'http-stream-quota') {
        writeSseFailedResponse(response, 'rate_limit_exceeded', "You've hit your usage limit. Try again at 12:00.");
      } else {
        response.writeHead(429, { 'content-type': 'application/json', 'retry-after-ms': '1' });
        response.end(JSON.stringify({ error: {
          code: mode === 'http-unknown-429' ? 'unknown_limit' : 'insufficient_quota',
          message: mode === 'http-unknown-429' ? 'Too many requests.' : 'Account credit balance exhausted.'
        } }));
      }
    });
    const sockets = new WebSocketServer({ server });
    sockets.on('connection', (socket) => socket.on('message', () => {
      wsRequests += 1;
      socket.send(JSON.stringify(mode === 'websocket-error-quota'
        ? { type: 'error', error: { type: 'usage_limit_reached', message: 'Limit reached.' } }
        : { type: 'response.failed', response: { id: 'resp_quota', status: 'failed', error: {
          code: 'usage_limit_reached', message: 'Limit reached. Try again tomorrow.'
        } } }));
    }));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    let error;
    try {
      const transport = mode.startsWith('websocket') ? 'websocket' : mode === 'auto-quota' ? 'auto' : 'http';
      await streamResponseText({
        ...createStreamOptions(`http://127.0.0.1:${server.address().port}/backend-api/codex/responses`, transport),
        onResponseCompleted() { completed += 1; }
      });
    } catch (caught) {
      error = caught;
    } finally {
      for (const socket of sockets.clients) socket.terminate();
      sockets.close();
      server.close();
    }
    const unknown = mode === 'http-unknown-429';
    assertEqual(error?.name, unknown ? 'ResponsesRateLimitedError' : 'ResponsesQuotaExceededError', `${mode} classification`);
    assertEqual(httpRequests + wsRequests, unknown ? 3 : 1, `${mode} quota never retries; unknown 429 keeps SDK retry budget`);
    assertEqual(completed, 0, `${mode} never completes`);
    if (mode === 'auto-quota') assertEqual(httpRequests, 0, 'structured quota never falls back to HTTP');
  }
}
