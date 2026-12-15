const assert = require('node:assert');
const { existsSync } = require('node:fs');
const { writeFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const path = require('node:path');
const vscode = require('vscode');
const manifest = require('../package.json');

async function run() {
  const extensionId = `${manifest.publisher}.${manifest.name}`.toLowerCase();
  const extension = vscode.extensions.getExtension(extensionId);
  assert(extension, 'Extension is not registered in VS Code.');
  const authenticationProvider = manifest.contributes.authentication?.find((provider) => provider.id === 'codex-for-copilot');
  assert(authenticationProvider, 'Codex authentication provider is not declared in the extension manifest.');
  assert.strictEqual(authenticationProvider.label, 'Codex for Copilot');
  assert.strictEqual(manifest.capabilities?.agentsWindow?.supported, true);
  const walkthrough = manifest.contributes.walkthroughs?.find((entry) => entry.id === 'codexGettingStarted');
  assert(walkthrough, 'Getting started walkthrough is not declared.');
  assert.deepStrictEqual(walkthrough.steps.map((step) => step.id), ['connectAccount', 'selectModel', 'agentsWindow']);
  for (const step of walkthrough.steps) {
    assert(existsSync(path.join(__dirname, '..', step.media.image)), `Missing walkthrough image for ${step.id}.`);
  }
  for (const command of ['codexForCopilot.auth.signInWithChatGPT', 'codexModelProvider.manage']) {
    assert(manifest.contributes.commands.some((entry) => entry.command === command), `Missing walkthrough command ${command}.`);
  }

  let modelDiscoveryRequestCount = 0;
  let responseRequestCount = 0;
  let mockServerFailure;
  const pendingMockRequests = new Set();
  const server = createServer((request, response) => {
    const requestTask = handleMockRequest(request, response)
      .catch((error) => {
        mockServerFailure ??= error;
        if (!response.headersSent) {
          response.writeHead(500, { 'content-type': 'text/plain' });
        }
        if (!response.writableEnded) {
          response.end('Mock server request failed.');
        }
      })
      .finally(() => pendingMockRequests.delete(requestTask));
    pendingMockRequests.add(requestTask);
  });

  async function handleMockRequest(request, response) {
    if (request.method === 'GET' && request.url?.startsWith('/backend-api/codex/models')) {
      modelDiscoveryRequestCount += 1;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        models: [
          {
            slug: 'gpt-5.4',
            display_name: 'GPT-5.4',
            description: 'Mock Codex model',
            context_window: 272000,
            max_context_window: 1000000,
            input_modalities: ['text'],
            supported_in_api: true,
            visibility: 'hide',
            comp_hash: 'mockhash',
            default_reasoning_level: 'high',
            supported_reasoning_levels: [
              { effort: 'low', description: 'Low reasoning' },
              { effort: 'high', description: 'High reasoning' }
            ]
          }
        ]
      }));
      return;
    }

    if (request.method === 'GET' && request.url === '/backend-api/wham/usage') {
      assert.strictEqual(request.headers.authorization, 'Bearer extension-host-smoke-token');
      assert.strictEqual(request.headers['user-agent'], expectedExtensionUserAgent());
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{}');
      return;
    }

    const chunks = [];
    for await (const chunk of request) {
      chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));

    if (request.method === 'POST' && request.url === '/backend-api/codex/responses/input_tokens') {
      assert.strictEqual(request.headers.authorization?.startsWith('Bearer '), true, 'Missing bearer authorization header for token count.');
      assert.strictEqual(request.headers['user-agent'], 'local.codex-for-copilot Codex for Copilot');
      assert.strictEqual(body.model, 'gpt-5.4');
      assert.strictEqual(body.input, 'Ping');
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ object: 'response.input_tokens', input_tokens: 11 }));
      return;
    }

    assert.strictEqual(request.method, 'POST');
    assert.strictEqual(request.url, '/backend-api/codex/responses');
    assert(request.headers.authorization?.startsWith('Bearer '), 'Missing bearer authorization header.');
    assert.strictEqual(request.headers['user-agent'], expectedExtensionUserAgent());
    assert.strictEqual(request.headers.originator, 'codex-for-copilot');
    assert.strictEqual(request.headers.version, manifest.version);
    assert.strictEqual(body.instructions, 'Extension host smoke instructions');
    assert.strictEqual(body.stream, true);
    assert.strictEqual(body.store, false);
    assert.strictEqual(body.model, 'gpt-5.4');
    assert.strictEqual('max_output_tokens' in body, false);
    assert.strictEqual(Object.keys(body).some((key) => key.toLowerCase().includes('context')), false);
    assert.strictEqual(JSON.stringify(body).includes('::context='), false);
    responseRequestCount += 1;

    if (responseRequestCount === 1) {
      assert.strictEqual(body.previous_response_id, undefined);
      assert.deepStrictEqual(body.input, [{ type: 'message', role: 'user', content: 'Profile start' }]);
      writeTextResponse(response, 'standard reply', 'resp_profile_standard');
      return;
    }

    if (responseRequestCount === 2) {
      assert.strictEqual(body.previous_response_id, 'resp_profile_standard');
      assert.deepStrictEqual(body.input, [{ type: 'message', role: 'user', content: 'Expand context' }]);
      writeTextResponse(response, 'long reply', 'resp_profile_long');
      return;
    }

    if (responseRequestCount === 3) {
      assert.strictEqual(body.previous_response_id, 'resp_profile_long');
      assert.deepStrictEqual(body.input, [{ type: 'message', role: 'user', content: 'Return to standard' }]);
      writeTextResponse(response, 'downgrade reply', 'resp_profile_downgrade');
      return;
    }

    response.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive'
    });
    if (responseRequestCount === 4) {
      assert.strictEqual(body.previous_response_id, undefined);
      response.write('data: {"type":"response.output_item.added","output_index":0,"item":{"id":"fc_extension_host","type":"function_call","call_id":"call_extension_host","name":"extension_host_smoke_tool","arguments":""}}\n\n');
      response.write('data: {"type":"response.function_call_arguments.done","item_id":"fc_extension_host","call_id":"call_extension_host","name":"extension_host_smoke_tool","arguments":"{\\"value\\":\\"ping\\"}"}\n\n');
      response.write('data: {"type":"response.completed","response":{"id":"resp_tool_loop","object":"response","status":"completed"}}\n\n');
      response.write('data: [DONE]\n\n');
      response.end();
      return;
    }

    assert.strictEqual(responseRequestCount, 5, 'Expected five language-model requests.');
    assert.strictEqual(body.previous_response_id, undefined, 'HTTP tool-result recovery must use complete replay.');
    assert.deepStrictEqual(body.input.slice(-2), [
      {
        type: 'function_call',
        call_id: 'call_extension_host',
        name: 'extension_host_smoke_tool',
        arguments: '{"value":"ping"}'
      },
      {
        type: 'function_call_output',
        call_id: 'call_extension_host',
        output: 'tool result'
      }
    ]);
    response.write('data: {"type":"response.reasoning_text.delta","delta":"Reasoning...","output_index":0,"content_index":0}\n\n');
    response.write('data: {"type":"response.output_text.delta","delta":"VS Code"}\n\n');
    response.write('data: {"type":"response.output_text.delta","delta":" tool-loop smoke passed"}\n\n');
    response.write('data: {"type":"response.completed","response":{"id":"resp_mock","object":"response","status":"completed","usage":{"input_tokens":11,"output_tokens":7,"total_tokens":18,"input_tokens_details":{"cached_tokens":3},"output_tokens_details":{"reasoning_tokens":2}}}}\n\n');
    response.write('data: [DONE]\n\n');
    response.end();
  }

  async function waitForPendingMockRequests() {
    while (pendingMockRequests.size > 0) {
      await Promise.all([...pendingMockRequests]);
    }
  }

  function throwIfMockServerFailed() {
    if (mockServerFailure !== undefined) {
      throw mockServerFailure;
    }
  }

  let config;
  let originalBaseURL;
  let originalInstructions;
  let originalTransport;
  let originalIncludeHiddenModels;
  let originalRequestIdentityProfile;
  let originalContextWindowMode;
  let originalEffectiveContextWindowPercent;
  let configCleanupFailure;
  let serverCleanupFailure;
  try {
    await listen(server);
    const address = server.address();
    config = vscode.workspace.getConfiguration('codexModelProvider');
    originalBaseURL = config.inspect('baseURL')?.globalValue;
    originalInstructions = config.inspect('instructions')?.globalValue;
    originalTransport = config.inspect('transport')?.globalValue;
    originalIncludeHiddenModels = config.inspect('includeHiddenModels')?.globalValue;
    originalRequestIdentityProfile = config.inspect('requestIdentityProfile')?.globalValue;
    originalContextWindowMode = config.inspect('contextWindowMode')?.globalValue;
    originalEffectiveContextWindowPercent = config.inspect('effectiveContextWindowPercent')?.globalValue;
    await config.update('baseURL', `http://127.0.0.1:${address.port}/backend-api/codex/responses`, vscode.ConfigurationTarget.Global);
    await config.update('instructions', 'Extension host smoke instructions', vscode.ConfigurationTarget.Global);
    await config.update('transport', 'http', vscode.ConfigurationTarget.Global);
    await config.update('includeHiddenModels', true, vscode.ConfigurationTarget.Global);
    await config.update('requestIdentityProfile', 'extension', vscode.ConfigurationTarget.Global);
    assert.strictEqual(config.get('includeHiddenModels'), true, 'Hidden-model opt-in was not effective before activation.');

    assert.strictEqual(config.get('experimentalStatefulMarkers'), false, 'Stateful markers must default off.');

    const models = await vscode.lm.selectChatModels({ vendor: 'codex-for-copilot' });
    assert(extension.isActive, 'Model selection did not activate the extension.');
    assert(modelDiscoveryRequestCount > 0, 'Model discovery did not reach the mock backend; verify isolated test credentials.');
    let model = models.find((candidate) => candidate.id === 'codex::gpt-5.4');
    assert(model, 'Hidden GPT-5.4 model was not selectable.');
    assert.strictEqual(model.name, 'GPT-5.4');
    assert.strictEqual(model.family, 'gpt-5.4');
    assert.strictEqual(config.get('contextWindowMode'), 'auto', 'The default context mode is auto.');
    assert.strictEqual(model.maxInputTokens, 950000, 'Default auto mode advertises the maximum budget.');
    await config.update('contextWindowMode', 'standard', vscode.ConfigurationTarget.Global);
    await waitForModelBudget(258400);
    await config.update('contextWindowMode', 'auto', vscode.ConfigurationTarget.Global);
    model = await waitForModelBudget(950000);

    assert.strictEqual(await collectText(await model.sendRequest([
      vscode.LanguageModelChatMessage.User('Profile start')
    ])), 'standard reply');
    assert.strictEqual(await collectText(await model.sendRequest([
      vscode.LanguageModelChatMessage.User('Profile start'),
      vscode.LanguageModelChatMessage.Assistant('standard reply'),
      vscode.LanguageModelChatMessage.User('Expand context')
    ])), 'long reply');
    assert.strictEqual(await collectText(await model.sendRequest([
      vscode.LanguageModelChatMessage.User('Profile start'),
      vscode.LanguageModelChatMessage.Assistant('standard reply'),
      vscode.LanguageModelChatMessage.User('Expand context'),
      vscode.LanguageModelChatMessage.Assistant('long reply'),
      vscode.LanguageModelChatMessage.User('Return to standard')
    ])), 'downgrade reply');

    assert.strictEqual(await model.countTokens('Ping'), 11);
    const tool = {
      name: 'extension_host_smoke_tool',
      description: 'Returns a deterministic smoke-test value.',
      inputSchema: {
        type: 'object',
        properties: { value: { type: 'string' } },
        required: ['value']
      }
    };
    const toolResponse = await model.sendRequest(
      [vscode.LanguageModelChatMessage.User('Ping')],
      { tools: [tool], toolMode: vscode.LanguageModelChatToolMode.Required }
    );
    const toolCalls = [];
    for await (const part of toolResponse.stream) {
      assert.notStrictEqual(part.mimeType, 'stateful_marker', 'Default responses must not emit restart-unsafe markers.');
      if (part instanceof vscode.LanguageModelToolCallPart) {
        toolCalls.push(part);
      }
    }
    assert.strictEqual(toolCalls.length, 1, 'Expected exactly one streamed tool call.');
    assert.strictEqual(toolCalls[0].callId, 'call_extension_host');
    assert.strictEqual(toolCalls[0].name, 'extension_host_smoke_tool');
    assert.deepStrictEqual(toolCalls[0].input, { value: 'ping' });

    const response = await model.sendRequest([
      vscode.LanguageModelChatMessage.User('Ping'),
      vscode.LanguageModelChatMessage.Assistant([toolCalls[0]]),
      vscode.LanguageModelChatMessage.User([
        new vscode.LanguageModelToolResultPart(toolCalls[0].callId, [new vscode.LanguageModelTextPart('tool result')])
      ])
    ], { tools: [tool] });
    assert.strictEqual(await collectText(response), 'VS Code tool-loop smoke passed');
    assert.strictEqual(responseRequestCount, 5);
    await waitForPendingMockRequests();
    throwIfMockServerFailed();

    await config.update('effectiveContextWindowPercent', 80, vscode.ConfigurationTarget.Global);
    await waitForModelBudget(800000);
    await config.update('contextWindowMode', 'standard', vscode.ConfigurationTarget.Global);
    await waitForModelBudget(217600);
    await config.update('contextWindowMode', 'long', vscode.ConfigurationTarget.Global);
    await waitForModelBudget(800000);

    if (process.env.CODEX_EXTENSION_HOST_SMOKE_RESULT_PATH) {
      await writeFile(process.env.CODEX_EXTENSION_HOST_SMOKE_RESULT_PATH, JSON.stringify({ passed: true }));
    }
    console.log(`Extension host smoke passed: profiles, token counting, and tool loop completed with ${model.vendor}/${model.id}.`);
  } finally {
    try {
      if (config) {
        await config.update('baseURL', originalBaseURL, vscode.ConfigurationTarget.Global);
        await config.update('instructions', originalInstructions, vscode.ConfigurationTarget.Global);
        await config.update('transport', originalTransport, vscode.ConfigurationTarget.Global);
        await config.update('includeHiddenModels', originalIncludeHiddenModels, vscode.ConfigurationTarget.Global);
        await config.update('requestIdentityProfile', originalRequestIdentityProfile, vscode.ConfigurationTarget.Global);
        await config.update('contextWindowMode', originalContextWindowMode, vscode.ConfigurationTarget.Global);
        await config.update('effectiveContextWindowPercent', originalEffectiveContextWindowPercent, vscode.ConfigurationTarget.Global);
      }
    } catch (error) {
      configCleanupFailure = error;
    }
    try {
      await closeServer(server);
      await waitForPendingMockRequests();
    } catch (error) {
      serverCleanupFailure = error;
    }
  }
  throwIfMockServerFailed();
  if (configCleanupFailure !== undefined) {
    throw configCleanupFailure;
  }
  if (serverCleanupFailure !== undefined) {
    throw serverCleanupFailure;
  }
}

async function waitForModelBudget(expected) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const models = await vscode.lm.selectChatModels({ vendor: 'codex-for-copilot' });
    const model = models.find((candidate) => candidate.id === 'codex::gpt-5.4');
    if (model?.maxInputTokens === expected) {
      return model;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for model input budget ${expected}.`);
}

async function collectText(response) {
  let text = '';
  for await (const chunk of response.text) {
    text += chunk;
  }
  return text;
}

function writeTextResponse(response, text, responseId) {
  response.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive'
  });
  response.write(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: text })}\n\n`);
  response.write(`data: ${JSON.stringify({ type: 'response.completed', response: { id: responseId, object: 'response', status: 'completed' } })}\n\n`);
  response.write('data: [DONE]\n\n');
  response.end();
}

function expectedExtensionUserAgent() {
  return `codex-for-copilot/${manifest.version} (${process.platform}; ${process.arch}; vscode/${vscode.version})`;
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
}

function closeServer(server) {
  if (!server.listening) {
    return Promise.resolve();
  }
  return new Promise((resolve) => server.close(resolve));
}

module.exports = { run };
