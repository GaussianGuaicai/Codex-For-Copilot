import { createRequire } from 'node:module';
import Module from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import { resolveTestTempDirectory } from './testTempDirectory.mjs';

const tempDir = await mkdtemp(join(resolveTestTempDirectory(), 'codex-for-copilot-web-search-tool-'));
const bundlePath = join(tempDir, 'webSearchTool.cjs');
const moduleLoad = Module._load;
const originalFetch = globalThis.fetch;
const require = createRequire(import.meta.url);

const registeredTools = new Map();
const vscodeMock = {
  lm: {
    registerTool(name, tool) {
      registeredTools.set(name, tool);
      return { dispose() {} };
    }
  }
};

await build({
  entryPoints: ['src/hostedTools/webSearchTool.ts'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  outfile: bundlePath,
  external: ['vscode']
});

Module._load = function patchedLoad(request, parent, isMain) {
  if (request === 'vscode') {
    return vscodeMock;
  }
  return moduleLoad.call(this, request, parent, isMain);
};

let fetchCalls = 0;
globalThis.fetch = async () => {
  fetchCalls += 1;
  throw new Error('Web Search must not send a request');
};

try {
  const { registerWebSearchTool } = require(bundlePath);
  registerWebSearchTool();
  await runRefusalSmokeTest();
  await runManifestSmokeTest();
  console.log('Smoke test passed: #webSearch refuses every caller other than Codex models without sending a request.');
} finally {
  Module._load = moduleLoad;
  globalThis.fetch = originalFetch;
  await rm(tempDir, { recursive: true, force: true });
}

async function runRefusalSmokeTest() {
  const tool = registeredTools.get('codexForCopilot_webSearch');
  assertEqual(Boolean(tool), true, 'the #webSearch tool is registered so Codex models can intercept it');
  assertEqual(tool.prepareInvocation, undefined, 'a refused search has nothing to confirm');

  for (const input of [{}, { query: 'latest news' }]) {
    let rejection;
    try {
      await tool.invoke({ input }, { isCancellationRequested: false });
    } catch (error) {
      rejection = error;
    }
    assertEqual(
      rejection?.message.includes('available only to Codex for Copilot models'),
      true,
      `invoking #webSearch with ${JSON.stringify(input)} is refused`
    );
  }
  assertEqual(fetchCalls, 0, 'a refused search sends no request');
}

async function runManifestSmokeTest() {
  const manifest = JSON.parse(await readFile('package.json', 'utf8'));
  const settings = manifest.contributes.configuration.properties;
  assertEqual(
    'codexModelProvider.webSearchForOtherModels' in settings,
    false,
    'no setting lets other models spend the ChatGPT plan through #webSearch'
  );
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
