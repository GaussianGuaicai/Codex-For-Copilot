import { loadBundled, assertEqual } from './testBundleHelper.mjs';
import { createServer } from 'node:http';
import OpenAI from 'openai';
import { WebSocketServer } from 'ws';

const loaded = await loadBundled('src/codexConnectionManager.ts');
try {
  const { CodexConnectionManager } = loaded.exports;
  const manager = new CodexConnectionManager();
  const base = {
    baseURL: 'https://chatgpt.com/backend-api/codex',
    authIdentity: 'auth-a',
    accountId: 'acct-a',
    compatibilityProfile: 'codex',
    sessionId: 'session-a',
    threadId: 'thread-a'
  };
  manager.markHttpFallback(base);
  assertEqual(manager.isHttpFallback(base), true, 'failed session falls back');
  assertEqual(manager.isHttpFallback({ ...base, sessionId: 'session-b' }), false, 'new session retries websocket');
  assertEqual(manager.isHttpFallback({ ...base, authIdentity: 'auth-b' }), false, 'other auth unaffected');
  const originalNow = Date.now;
  const start = originalNow();
  try {
    Date.now = () => start + 30_000;
    manager.markHttpFallback(base);
    assertEqual(manager.isHttpFallback(base), true, 'repeated fallback remains active');
    Date.now = () => start + 60_001;
    assertEqual(manager.isHttpFallback(base), false, 'fallback expires and permits a websocket retry');
    manager.markHttpFallback(base);
    assertEqual(manager.isHttpFallback(base), true, 'a new failure starts a new cooldown');
  } finally {
    Date.now = originalNow;
  }
  const server = createServer();
  const sockets = new WebSocketServer({ server });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/v1`;
    const client = new OpenAI({ apiKey: 'test-key', baseURL: url });
    const scope = { ...base, baseURL: url, sessionId: 'concurrent' };
    const now = Date.now;
    const started = now();
    Date.now = () => started;
    try {
      manager.markHttpFallback(scope);
      Date.now = () => started + 60_001;
      const attempts = await Promise.all(Array.from({ length: 4 }, async () => {
        assertEqual(manager.isHttpFallback(scope), false, 'expired cooldown permits attempts');
        return manager.getOrCreate(scope, client, {});
      }));
      assertEqual(new Set(attempts.map((attempt) => attempt.session)).size, 1, 'same-thread concurrent attempts obtain the same session');
      const other = manager.getOrCreate({ ...scope, threadId: 'other-thread' }, client, {});
      assertEqual(other.session === attempts[0].session, false, 'different threads use different sessions');
      manager.markHttpFallback(scope);
      assertEqual(manager.isHttpFallback({ ...scope, threadId: 'other-thread' }), true, 'failed attempt cools down the entire session');
    } finally {
      Date.now = now;
      manager.dispose();
    }
  } finally {
    sockets.close();
    server.close();
  }
  manager.dispose();
  console.log('Smoke test passed: HTTP fallback is scoped to one Codex session.');
} finally {
  await loaded.dispose();
}
