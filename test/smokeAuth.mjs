import { createRequire } from 'node:module';
import Module from 'node:module';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { build } from 'esbuild';
import { resolveTestTempDirectory } from './testTempDirectory.mjs';

const tempDir = await mkdtemp(join(resolveTestTempDirectory(), 'codex-for-copilot-auth-'));
const bundlePath = join(tempDir, 'auth.cjs');
const entryPath = join(tempDir, 'auth-entry.ts');
const repoImport = (relativePath) => JSON.stringify(join(process.cwd(), relativePath));
const require = createRequire(import.meta.url);
const moduleLoad = Module._load;
const nativeFetch = globalThis.fetch;
const configValues = new Map();
let onInformationMessage = async () => undefined;
let cancelDeviceLogin;
class EventEmitter {
  constructor() {
    this.listeners = new Set();
    this.event = (listener) => {
      this.listeners.add(listener);
      return { dispose: () => this.listeners.delete(listener) };
    };
  }
  fire(value) {
    for (const listener of this.listeners) {
      listener(value);
    }
  }
  dispose() {
    this.listeners.clear();
  }
}
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === 'vscode') {
    return {
      workspace: {
        getConfiguration: () => ({ get: (key, fallback) => configValues.has(key) ? configValues.get(key) : fallback }),
        fs: {
          stat: async (uri) => {
            const fileStat = await stat(uri.fsPath);
            return { mtime: fileStat.mtimeMs };
          },
          delete: async (uri) => {
            await rm(uri.fsPath);
          }
        }
      },
      window: {
        showErrorMessage: async () => undefined,
        showInformationMessage: (...args) => onInformationMessage(...args),
        withProgress: async (_options, task) => {
          const cancellation = new EventEmitter();
          cancelDeviceLogin = () => cancellation.fire();
          return task({ report() {} }, { isCancellationRequested: false, onCancellationRequested: cancellation.event });
        }
      },
      ProgressLocation: { Notification: 15 },
      commands: { executeCommand: async () => undefined },
      EventEmitter
    };
  }
  return moduleLoad.call(this, request, parent, isMain);
};
await import('node:fs/promises').then(({ writeFile }) => writeFile(entryPath, `
export * from ${repoImport('src/auth/codexAccountIdentity')};
export * from ${repoImport('src/auth/codexJwt')};
export * from ${repoImport('src/auth/codexAuthManager')};
export * from ${repoImport('src/auth/codexAuthTypes')};
export * from ${repoImport('src/auth/codexAuthRequest')};
export * from ${repoImport('src/auth/codexAuthLock')};
export * from ${repoImport('src/auth/codexSecretStore')};
export * from ${repoImport('src/auth/codexPkce')};
export * from ${repoImport('src/auth/codexOAuthClient')};
export * from ${repoImport('src/auth/codexAuthenticationProvider')};
export * from ${repoImport('src/auth/codexLoopbackLogin')};
export * from ${repoImport('src/auth/codexDeviceCodeLogin')};
export * from ${repoImport('src/secrets')};
`));

await build({
  entryPoints: [entryPath],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  outfile: bundlePath,
  external: ['vscode']
});

try {
  const auth = require(bundlePath);
  const futureToken = jwt({ exp: Math.floor(Date.now() / 1000) + 3600, email: 'user@example.com' });
  const soonToken = jwt({ exp: Math.floor(Date.now() / 1000) + 60 });
  const valid = {
    tokens: {
      id_token: futureToken,
      access_token: futureToken,
      refresh_token: 'refresh-token',
      account_id: 'acct_1'
    },
    lastRefreshAt: new Date().toISOString()
  };

  assertEqual(auth.getJwtExpiration(futureToken), JSON.parse(Buffer.from(futureToken.split('.')[1], 'base64url').toString()).exp * 1000, 'jwt expiration');
  assertEqual(auth.getJwtExpiration('not-a-jwt'), undefined, 'malformed jwt expiration');
  assertEqual(auth.isJwtExpiringSoon(soonToken, 5 * 60 * 1000), true, 'expiring soon');
  assertEqual(auth.needsRefresh({ ...valid, tokens: { ...valid.tokens, access_token: soonToken } }), true, 'refresh when access token expires soon');
  assertEqual(auth.needsRefresh(valid), false, 'no refresh for a fresh access token and recent refresh');
  assertEqual(auth.needsRefresh({ ...valid, lastRefreshAt: new Date(Date.now() - 9 * 24 * 60 * 60 * 1000).toISOString() }), true, 'refresh when the last refresh is old');

  const nestedTokens = {
    id_token: jwt({
      'https://api.openai.com/auth': { chatgpt_account_id: 'nested-workspace', chatgpt_user_id: 'nested-user' },
      'https://api.openai.com/profile': { email: 'nested@example.com' }
    }),
    access_token: futureToken,
    refresh_token: 'nested-refresh'
  };
  const nestedIdentity = auth.parseCodexAccountIdentity(nestedTokens);
  assertEqual(nestedIdentity.accountId, 'nested-workspace', 'identity parser reads the nested workspace claim without account_id');
  assertEqual(nestedIdentity.userId, 'nested-user', 'identity parser reads the nested user claim');
  assertEqual(nestedIdentity.email, 'nested@example.com', 'identity parser reads the nested profile email');
  const explicitIdentity = auth.parseCodexAccountIdentity({ ...nestedTokens, account_id: 'explicit-workspace' }, 'explicit@example.com');
  assertEqual(explicitIdentity.accountId, 'explicit-workspace', 'explicit workspace selection takes precedence over JWT claims');
  assertEqual(explicitIdentity.email, 'explicit@example.com', 'explicit email takes precedence over JWT claims');
  const legacyIdentity = auth.parseCodexAccountIdentity({
    ...nestedTokens,
    id_token: jwt({
      'https://api.openai.com/auth.chatgpt_account_id': 'legacy-workspace',
      'https://api.openai.com/auth.user_id': 'legacy-user',
      'https://api.openai.com/profile.email': 'legacy@example.com'
    })
  });
  assertEqual(legacyIdentity.accountId, 'legacy-workspace', 'legacy dotted workspace claims remain supported');
  assertEqual(legacyIdentity.userId, 'legacy-user', 'legacy dotted user claims remain supported');
  assertEqual(legacyIdentity.email, 'legacy@example.com', 'legacy dotted profile claims remain supported');
  assertEqual(auth.parseCodexAccountIdentity({
    ...nestedTokens,
    id_token: jwt({ 'https://api.openai.com/auth': { user_id: 'alternate-user' } })
  }).userId, 'alternate-user', 'nested user_id remains a supported owner claim');
  for (const invalidClaim of [null, [], 'invalid', { chatgpt_account_id: 42, chatgpt_user_id: false, email: [] }]) {
    const identity = auth.parseCodexAccountIdentity({
      ...nestedTokens,
      id_token: jwt({ 'https://api.openai.com/auth': invalidClaim, 'https://api.openai.com/profile': invalidClaim })
    });
    assertEqual(JSON.stringify(identity), '{}', 'malformed namespaced claims are ignored');
  }
  assertEqual(auth.parseCodexAccountIdentity({ ...nestedTokens, id_token: 'malformed', account_id: 'explicit-workspace' }).accountId, 'explicit-workspace', 'malformed JWTs do not discard explicit workspace selection');

  const nestedSecrets = new Map();
  const nestedStore = new auth.CodexSecretStore({
    async get(key) { return nestedSecrets.get(key); },
    async store(key, value) { nestedSecrets.set(key, value); },
    async delete(key) { nestedSecrets.delete(key); }
  });
  const nestedOAuth = new auth.CodexOAuthClient(async () => new Response(JSON.stringify(nestedTokens), { status: 200 }));
  const nestedManager = new auth.CodexAuthManager(
    nestedStore,
    () => ({ async withLock(callback) { return callback(); } }),
    nestedOAuth
  );
  const nestedLoginTokens = await nestedOAuth.exchangeAuthorizationCode('test-code', 'http://localhost/auth/callback', 'test-verifier');
  assertEqual(nestedLoginTokens.account_id, undefined, 'OAuth regression fixture has no top-level account_id');
  const nestedKey = await nestedManager.completeSignIn(nestedLoginTokens);
  assertEqual((await nestedManager.getCredentialSnapshot(nestedKey)).accountId, 'nested-workspace', 'native sign-in resolves the workspace from the JWT');
  assertEqual((await nestedManager.getStatus(nestedKey)).accountId, 'nested-workspace', 'auth status reports the resolved workspace');
  assertEqual((await nestedManager.listAccounts())[0].accountId, 'nested-workspace', 'account listing reports the resolved workspace');
  assertEqual(await nestedManager.completeSignIn(nestedLoginTokens), nestedKey, 'signing in again reuses the verified nested owner');
  const restoredNestedManager = new auth.CodexAuthManager(
    nestedStore,
    () => ({ async withLock(callback) { return callback(); } }),
    { async refresh() { throw new Error('stored snapshots must not refresh'); }, async revoke() {} }
  );
  assertEqual((await restoredNestedManager.getStoredCredentialSnapshot(nestedKey)).accountId, 'nested-workspace', 'existing OAuth records without account_id work without signing in again');
  const storedNestedCredentials = await auth.getCodexCredentialsForAccount(restoredNestedManager, nestedKey, false);
  assertEqual(storedNestedCredentials.headers['ChatGPT-Account-ID'], 'nested-workspace', 'inactive account usage retains the resolved workspace header');
  restoredNestedManager.dispose();
  const nestedHeaders = [];
  const nestedResponse = await auth.codexFetch(nestedManager, 'https://chatgpt.com/backend-api/wham/usage', {}, async (_input, init) => {
    nestedHeaders.push(init.headers['ChatGPT-Account-ID']);
    return new Response('', { status: nestedHeaders.length === 1 ? 401 : 200 });
  }, nestedKey);
  assertEqual(nestedResponse.status, 200, 'nested OAuth credentials recover after a refresh');
  assertEqual(JSON.stringify(nestedHeaders), JSON.stringify(['nested-workspace', 'nested-workspace']), 'initial and refreshed requests both send the workspace header');
  const refreshedNestedCredentials = await auth.getCodexCredentialsForAccount(nestedManager, nestedKey);
  assertEqual(refreshedNestedCredentials.headers['ChatGPT-Account-ID'], 'nested-workspace', 'active provider credentials retain the resolved workspace header');
  nestedManager.dispose();

  const signedInSecrets = new Map();
  const signedInSecretStorage = {
    async get(key) { return signedInSecrets.get(key); },
    async store(key, value) { signedInSecrets.set(key, value); },
    async delete(key) { signedInSecrets.delete(key); }
  };
  const signedInRefreshCalls = [];
  let signedInRevokeCalls = 0;
  const signedInManager = new auth.CodexAuthManager(
    new auth.CodexSecretStore(signedInSecretStorage),
    () => ({ async withLock(callback) { return callback(); } }),
    {
      async refresh(refreshToken) {
        signedInRefreshCalls.push(refreshToken);
        return { access_token: futureToken, refresh_token: 'rotated-refresh-token', account_id: 'acct_2' };
      },
      async revoke() { signedInRevokeCalls += 1; }
    }
  );
  const signedInEvents = [];
  const signedInSubscription = signedInManager.onDidChangeAuth((event) => signedInEvents.push(event));
  const signedInAccountKey = await signedInManager.completeSignIn({
      id_token: futureToken,
      access_token: soonToken,
      refresh_token: 'signed-in-refresh-token',
      account_id: 'acct_1'
    });
  const accountSecretKey = `codexForCopilot.codexAuthAccount.${signedInAccountKey}`;
  const signedInBeforeRefresh = JSON.parse(signedInSecrets.get(accountSecretKey));
  assertEqual(signedInBeforeRefresh.source, 'extensionOAuth', 'sign-in stores an extension credential');
  assertEqual(signedInBeforeRefresh.tokens.refresh_token, 'signed-in-refresh-token', 'sign-in stores its refresh token');
  const refreshedSignInSnapshot = await signedInManager.getCredentialSnapshot();
  const signedInAfterRefresh = JSON.parse(signedInSecrets.get(accountSecretKey));
  assertEqual(refreshedSignInSnapshot.source, 'extensionOAuth', 'the credential source is unchanged after refresh');
  assertEqual(refreshedSignInSnapshot.refreshable, true, 'signed-in credentials are refreshable');
  assertEqual(JSON.stringify(signedInRefreshCalls), JSON.stringify(['signed-in-refresh-token']), 'an expiring sign-in enters the automatic refresh path');
  assertEqual(signedInAfterRefresh.tokens.refresh_token, 'rotated-refresh-token', 'refresh persists refresh-token rotation');
  assertEqual(signedInAfterRefresh.tokens.account_id, 'acct_2', 'refresh persists refreshed account metadata');
  assertEqual(JSON.stringify(signedInEvents.map((event) => event.reason)), JSON.stringify(['signedIn', 'tokensRefreshed']), 'sign-in emits sign-in and refresh events');
  await signedInManager.signOut();
  assertEqual(signedInSecrets.has(accountSecretKey), false, 'sign-out removes the stored credential');
  assertEqual(signedInRevokeCalls, 1, 'sign-out revokes the extension credential');
  signedInSubscription.dispose();
  signedInManager.dispose();

  const staleSecrets = new Map();
  const staleStorage = new auth.CodexSecretStore({
    async get(key) { return staleSecrets.get(key); },
    async store(key, value) { staleSecrets.set(key, value); },
    async delete(key) { staleSecrets.delete(key); }
  });
  let staleRefreshCalls = 0;
  const staleManager = new auth.CodexAuthManager(
    staleStorage,
    () => ({ async withLock(callback) { return callback(); } }),
    {
      async refresh(refreshToken) {
        staleRefreshCalls += 1;
        if (refreshToken !== 'initial-refresh') throw new Error('Refresh token was already rotated.');
        return { access_token: 'new-access', refresh_token: 'rotated-refresh' };
      },
      async revoke() {}
    }
  );
  const staleAccountKey = await staleManager.completeSignIn({ id_token: futureToken, access_token: futureToken, refresh_token: 'initial-refresh' });
  const staleSnapshot = await staleManager.getCredentialSnapshot(staleAccountKey);
  const staleContext = { accountKey: staleAccountKey, snapshotRevision: staleSnapshot.revision, visibleActivity: false, reason: 'http401' };
  const refreshedSnapshot = await staleManager.recoverFromUnauthorized(staleContext);
  const delayedRetrySnapshot = await staleManager.recoverFromUnauthorized(staleContext);
  assertEqual(delayedRetrySnapshot.accessToken, refreshedSnapshot.accessToken, 'delayed 401 reuses the token refreshed for its original revision');
  assertEqual(staleRefreshCalls, 1, 'delayed 401 does not rotate a one-use refresh token twice');
  staleManager.dispose();

  const lockedSecrets = new Map();
  const lockedStorage = new auth.CodexSecretStore({
    async get(key) { return lockedSecrets.get(key); },
    async store(key, value) { lockedSecrets.set(key, value); },
    async delete(key) { lockedSecrets.delete(key); }
  });
  let lockedRefreshCalls = 0;
  const lockedOAuth = {
    async refresh() {
      lockedRefreshCalls += 1;
      if (lockedRefreshCalls > 1) throw new Error('Cross-window refresh token was already rotated.');
      return { access_token: 'locked-new-access', refresh_token: 'locked-new-refresh' };
    },
    async revoke() {}
  };
  const firstWindow = new auth.CodexAuthManager(lockedStorage, () => ({ async withLock(callback) { return callback(); } }), lockedOAuth);
  const lockedAccountKey = await firstWindow.completeSignIn({ id_token: futureToken, access_token: futureToken, refresh_token: 'locked-original-refresh' });
  const lockedOriginal = await firstWindow.getCredentialSnapshot(lockedAccountKey);
  const lockedContext = { accountKey: lockedAccountKey, snapshotRevision: lockedOriginal.revision, visibleActivity: false, reason: 'http401' };
  const secondWindow = new auth.CodexAuthManager(lockedStorage, () => ({ async withLock(callback) {
    await firstWindow.recoverFromUnauthorized(lockedContext);
    return callback();
  } }), lockedOAuth);
  const lockedResult = await secondWindow.recoverFromUnauthorized(lockedContext);
  assertEqual(lockedResult.accessToken, 'locked-new-access', 'waiting window reads rotated credentials after acquiring the lock');
  assertEqual(lockedRefreshCalls, 1, 'waiting window does not reuse a refresh token rotated by another window');
  firstWindow.dispose();
  secondWindow.dispose();

  const rejectedSecrets = new Map();
  const rejectedStorage = new auth.CodexSecretStore({
    async get(key) { return rejectedSecrets.get(key); },
    async store(key, value) { rejectedSecrets.set(key, value); },
    async delete(key) { rejectedSecrets.delete(key); }
  });
  let rejectedRefreshCalls = 0;
  const rejectedManager = new auth.CodexAuthManager(
    rejectedStorage,
    () => ({ async withLock(callback) { return callback(); } }),
    {
      async refresh() {
        rejectedRefreshCalls += 1;
        throw new auth.TokenRefreshError('Refresh credential rejected.', true, 401, 'invalid_grant');
      },
      async revoke() {}
    }
  );
  const rejectedEvents = [];
  rejectedManager.onDidChangeAuth((event) => rejectedEvents.push(event));
  const rejectedAccountKey = await rejectedManager.completeSignIn({ id_token: futureToken, access_token: soonToken, refresh_token: 'rejected-refresh', account_id: 'workspace-rejected' });
  await assertRejects(() => rejectedManager.getCredentialSnapshot(rejectedAccountKey), 'permanent proactive refresh rejection requires reauthentication');
  assertEqual((await rejectedManager.getStatus(rejectedAccountKey)).reauthRequired, true, 'rejected proactive refresh marks the account as requiring reauthentication');
  await assertRejects(() => rejectedManager.getCredentialSnapshot(rejectedAccountKey), 'rejected account does not refresh again');
  assertEqual(rejectedRefreshCalls, 1, 'permanent proactive rejection does not flood the token endpoint');
  assertEqual(rejectedEvents.filter((event) => event.reason === 'reauthRequired').length, 1, 'permanent proactive rejection emits one reauthentication event');
  await rejectedManager.completeSignIn({ id_token: futureToken, access_token: futureToken, refresh_token: 'recovered-refresh', account_id: 'workspace-rejected' });
  assertEqual((await rejectedManager.getStatus(rejectedAccountKey)).reauthRequired, false, 'signing in again clears reauthentication state');
  const stillValidSnapshot = await rejectedManager.getCredentialSnapshot(rejectedAccountKey);
  await assertRejects(() => rejectedManager.recoverFromUnauthorized({
    accountKey: rejectedAccountKey,
    snapshotRevision: stillValidSnapshot.revision,
    visibleActivity: false,
    reason: 'http401'
  }), '401 refresh rejection requires reauthentication even before access-token expiry');
  await assertRejects(() => rejectedManager.getCredentialSnapshot(rejectedAccountKey), 'rejected unexpired access token is not sent to the backend again');
  rejectedManager.dispose();

  const periodicSecrets = new Map();
  const periodicCalls = [];
  const periodicManager = new auth.CodexAuthManager(
    new auth.CodexSecretStore({
      async get(key) { return periodicSecrets.get(key); },
      async store(key, value) { periodicSecrets.set(key, value); },
      async delete(key) { periodicSecrets.delete(key); }
    }),
    () => ({ async withLock(callback) { return callback(); } }),
    {
      async refresh(refreshToken) {
        periodicCalls.push(refreshToken);
        if (refreshToken.startsWith('broken-')) throw new auth.TokenRefreshError('Revoked.', true, 401, 'invalid_grant');
        return { access_token: futureToken, refresh_token: `rotated-${refreshToken}` };
      },
      async revoke() {}
    }
  );
  const activeKey = await periodicManager.completeSignIn(accountTokens('active', 'workspace', 'active@example.com', soonToken));
  const inactiveKey = await periodicManager.completeSignIn(accountTokens('inactive', 'workspace', 'inactive@example.com', soonToken));
  const freshKey = await periodicManager.completeSignIn(accountTokens('fresh', 'workspace', 'fresh@example.com', futureToken));
  const brokenKey = await periodicManager.completeSignIn({ ...accountTokens('broken', 'workspace', 'broken@example.com', soonToken), refresh_token: 'broken-refresh' });
  const originalSetInterval = globalThis.setInterval;
  const originalClearInterval = globalThis.clearInterval;
  let periodicTick;
  let periodicInterval;
  let periodicTimer;
  let timerRegistrations = 0;
  let timerCleared = false;
  globalThis.setInterval = (callback, interval) => {
    timerRegistrations += 1;
    periodicTick = callback;
    periodicInterval = interval;
    periodicTimer = originalSetInterval(() => {}, interval);
    return periodicTimer;
  };
  globalThis.clearInterval = (timer) => {
    if (timer === periodicTimer) timerCleared = true;
    return originalClearInterval(timer);
  };
  try {
    await periodicManager.startPeriodicRefresh();
    await periodicManager.startPeriodicRefresh();
    assertEqual(timerRegistrations, 1, 'background refresh starts only one scheduler');
    assertEqual(periodicInterval, 5 * 60 * 1000, 'background credential refresh checks every five minutes');
    assertEqual(JSON.stringify(periodicCalls.sort()), JSON.stringify(['active-workspace-refresh', 'broken-refresh', 'inactive-workspace-refresh'].sort()), 'startup checks active and inactive expiring accounts independently');
    assertEqual((await periodicManager.getActiveAccountKey()), activeKey, 'background refresh does not switch accounts');
    assertEqual((await periodicManager.getStoredCredentialSnapshot(inactiveKey)).accessToken, futureToken, 'inactive account stores its rotated access token');
    assertEqual((await periodicManager.getStoredCredentialSnapshot(freshKey)).accessToken, futureToken, 'fresh inactive account is not refreshed unnecessarily');
    assertEqual((await periodicManager.getStatus(brokenKey)).reauthRequired, true, 'a rejected inactive account is marked without blocking others');
    const renewedInactive = new Promise((resolve) => {
      const subscription = periodicManager.onDidChangeAuth((event) => {
        if (event.reason === 'tokensRefreshed' && event.accountKey === inactiveKey) {
          subscription.dispose();
          resolve();
        }
      });
    });
    await periodicManager.completeSignIn(accountTokens('inactive', 'workspace', 'inactive@example.com', soonToken));
    periodicTick();
    await renewedInactive;
    assertEqual(periodicCalls.filter((token) => token === 'broken-refresh').length, 1, 'periodic ticks do not retry permanently rejected credentials');
  } finally {
    periodicManager.dispose();
    globalThis.setInterval = originalSetInterval;
    globalThis.clearInterval = originalClearInterval;
  }
  assertEqual(timerCleared, true, 'disposing the auth manager stops periodic credential refresh');

  const profileIdentity = auth.parseCodexAccountIdentity({
    id_token: jwt({ 'https://api.openai.com/auth.chatgpt_user_id': 'profile-user', 'https://api.openai.com/profile.email': 'profile@example.com' }),
    access_token: futureToken,
    refresh_token: 'profile-refresh',
    account_id: 'workspace-profile'
  });
  assertEqual(profileIdentity.email, 'profile@example.com', 'identity parser reads the profile email claim');

  const multiAccountSecrets = new Map();
  const multiAccountManager = createSignedInManager(auth, multiAccountSecrets);
  const userAWorkspaceOne = accountTokens('user-a', 'workspace-1', 'a@example.com', 'user-a-token');
  const userBWorkspaceOne = accountTokens('user-b', 'workspace-1', 'b@example.com', 'user-b-token');
  const userAWorkspaceTwo = accountTokens('user-a', 'workspace-2', 'a@example.com', 'user-a-workspace-two-token');
  const userAKey = await multiAccountManager.completeSignIn(userAWorkspaceOne);
  const userBKey = await multiAccountManager.completeSignIn(userBWorkspaceOne);
  assertEqual((await multiAccountManager.listAccounts()).length, 2, 'different users in one workspace retain separate accounts');
  assertEqual(userAKey === userBKey, false, 'different users in one workspace receive distinct local keys');
  await multiAccountManager.switchAccount(userAKey);
  assertEqual((await multiAccountManager.getCredentialSnapshot()).accessToken, 'user-a-token', 'switching restores user A credentials');
  await multiAccountManager.switchAccount(userBKey);
  assertEqual((await multiAccountManager.getCredentialSnapshot()).accessToken, 'user-b-token', 'switching restores user B credentials');
  const inactiveAccountCredentials = await auth.getCodexCredentialsForAccount(multiAccountManager, userAKey, false);
  assertEqual(inactiveAccountCredentials.apiKey, 'user-a-token', 'inactive account usage credentials retain the stored token');
  assertEqual(inactiveAccountCredentials.authManager, undefined, 'inactive account usage credentials do not trigger refresh or 401 retry');
  const updatedUserAKey = await multiAccountManager.completeSignIn(accountTokens('user-a', 'workspace-1', 'a@example.com', 'user-a-new-token'));
  assertEqual(updatedUserAKey, userAKey, 'signing in again as the same owner reuses its local key');
  assertEqual((await multiAccountManager.listAccounts()).length, 2, 'signing in again as the same owner does not duplicate the account');
  assertEqual((await multiAccountManager.getCredentialSnapshot(userAKey)).accessToken, 'user-a-new-token', 'signing in again updates the existing owner credentials');
  const userAWorkspaceTwoKey = await multiAccountManager.completeSignIn(userAWorkspaceTwo);
  assertEqual(userAWorkspaceTwoKey === userAKey, false, 'the same user in a different workspace receives a separate local key');
  assertEqual((await multiAccountManager.listAccounts()).length, 3, 'the same user can retain independent workspace accounts');
  const multiAccountProvider = new auth.CodexAuthenticationProvider(multiAccountManager);
  const multiAccountSessions = await multiAccountProvider.getSessions(undefined, {});
  assertEqual(multiAccountSessions.length, 3, 'each stored owner produces a VS Code authentication session');
  assertEqual(new Set(multiAccountSessions.map((session) => session.id)).size, 3, 'stored owners produce distinct VS Code authentication session IDs');
  for (const session of multiAccountSessions) {
    const stored = await multiAccountManager.getStoredCredentialSnapshot(session.account.id);
    assertEqual(session.accessToken === stored.accessToken, false, 'a VS Code session never carries the stored ChatGPT access token');
    assertEqual(session.accessToken.startsWith(auth.CODEX_SESSION_TOKEN_PREFIX), true, 'a VS Code session carries an opaque placeholder');
  }
  multiAccountProvider.dispose();
  multiAccountManager.dispose();

  const legacyUserATokens = accountTokens('user-a', 'workspace-1', 'a@example.com', 'legacy-user-a-token');
  const legacyV2Secrets = new Map([
    ['codexForCopilot.codexAuthAccounts', JSON.stringify({ accountKeys: ['workspace-1'], activeAccountKey: 'workspace-1' })],
    ['codexForCopilot.codexAuthAccount.workspace-1', JSON.stringify({ schemaVersion: 2, source: 'extensionOAuth', revision: 'legacy-user-a', tokens: legacyUserATokens, email: 'a@example.com', lastRefreshAt: new Date().toISOString() })]
  ]);
  const legacyV2Manager = createSignedInManager(auth, legacyV2Secrets);
  const legacyUserBKey = await legacyV2Manager.completeSignIn(userBWorkspaceOne);
  assertEqual(legacyUserBKey === 'workspace-1', false, 'legacy workspace key does not overwrite another user in the workspace');
  assertEqual(JSON.parse(legacyV2Secrets.get('codexForCopilot.codexAuthAccount.workspace-1')).tokens.access_token, 'legacy-user-a-token', 'legacy workspace credential remains unchanged');
  assertEqual((await legacyV2Manager.listAccounts()).length, 2, 'legacy storage retains both owners after sign-in');
  assertEqual(await legacyV2Manager.completeSignIn(userAWorkspaceOne), 'workspace-1', 'signing in again as the legacy owner retains its existing workspace key');
  legacyV2Manager.dispose();

  const rawImportedSecrets = new Map([
    ['codexForCopilot.codexAuthBundle', JSON.stringify({ auth_mode: 'chatgpt', tokens: valid.tokens, last_refresh: new Date().toISOString() })]
  ]);
  const rawImportedStore = new auth.CodexSecretStore({
    async get(key) { return rawImportedSecrets.get(key); },
    async store(key, value) { rawImportedSecrets.set(key, value); },
    async delete(key) { rawImportedSecrets.delete(key); }
  });
  assertEqual(await rawImportedStore.getCredential(), undefined, 'a pre-index Codex CLI auth.json bundle is never used');
  assertEqual((await rawImportedStore.listAccountKeys()).length, 0, 'a pre-index Codex CLI auth.json bundle is not migrated');
  assertEqual(await rawImportedStore.removeCodexCliCredentials(), 1, 'a pre-index Codex CLI auth.json bundle is removed');
  assertEqual(rawImportedSecrets.has('codexForCopilot.codexAuthBundle'), false, 'the pre-index bundle secret is deleted');

  const legacyOAuthRecord = { schemaVersion: 2, source: 'extensionOAuth', revision: 'legacy-oauth', tokens: valid.tokens, lastRefreshAt: new Date().toISOString() };
  const migratedOAuthSecrets = new Map([['codexForCopilot.codexAuthBundle', JSON.stringify(legacyOAuthRecord)]]);
  const migratedOAuthStore = new auth.CodexSecretStore({
    async get(key) { return migratedOAuthSecrets.get(key); },
    async store(key, value) { migratedOAuthSecrets.set(key, value); },
    async delete(key) { migratedOAuthSecrets.delete(key); }
  });
  assertEqual((await migratedOAuthStore.getCredential()).source, 'extensionOAuth', 'a pre-index extension sign-in migrates into the account index');
  assertEqual(migratedOAuthSecrets.has('codexForCopilot.codexAuthBundle'), false, 'legacy single-key record is removed after migration');

  for (const failingKey of ['codexForCopilot.codexAuthAccount.acct_1', 'codexForCopilot.codexAuthAccounts']) {
    const migrationSecrets = new Map([
      ['codexForCopilot.codexAuthBundle', JSON.stringify(legacyOAuthRecord)]
    ]);
    const migrationStore = new auth.CodexSecretStore({
      async get(key) { return migrationSecrets.get(key); },
      async store(key, value) {
        if (key === failingKey) throw new Error('temporary SecretStorage failure');
        migrationSecrets.set(key, value);
      },
      async delete(key) { migrationSecrets.delete(key); }
    });
    await migrationStore.listAccountKeys();
    assertEqual(migrationSecrets.has('codexForCopilot.codexAuthBundle'), true, `legacy secret survives failed migration write for ${failingKey}`);
  }

  // Accounts imported from the Codex CLI's auth.json, or loaded from it, are deleted without revocation.
  const cliSecrets = new Map();
  const cliStore = new auth.CodexSecretStore({
    async get(key) { return cliSecrets.get(key); },
    async store(key, value) { cliSecrets.set(key, value); },
    async delete(key) { cliSecrets.delete(key); }
  });
  let cliRevokeCalls = 0;
  let cliRefreshCalls = 0;
  const cliManager = new auth.CodexAuthManager(
    cliStore,
    () => ({ async withLock(callback) { return callback(); } }),
    {
      async refresh() { cliRefreshCalls += 1; throw new Error('Codex CLI credentials must not refresh'); },
      async revoke() { cliRevokeCalls += 1; }
    }
  );
  const ownKey = await cliManager.completeSignIn(accountTokens('own-user', 'own-workspace', 'own@example.com', futureToken));
  const cliIndex = JSON.parse(cliSecrets.get('codexForCopilot.codexAuthAccounts'));
  cliSecrets.set('codexForCopilot.codexAuthAccount.imported', JSON.stringify({ schemaVersion: 2, source: 'importedAuthJson', revision: 'imported', tokens: accountTokens('cli-user', 'cli-workspace', 'cli@example.com', futureToken), lastRefreshAt: new Date().toISOString() }));
  cliSecrets.set('codexForCopilot.codexAuthAccount.legacy-acct', JSON.stringify({ schemaVersion: 2, source: 'legacyCodexFile', revision: 'legacy', accessToken: futureToken, accountId: 'legacy-acct', loadedAt: new Date().toISOString() }));
  cliSecrets.set('codexForCopilot.codexAuthAccounts', JSON.stringify({ accountKeys: ['dangling', ...cliIndex.accountKeys, 'imported', 'legacy-acct'], activeAccountKey: 'imported' }));
  cliSecrets.set('codexForCopilot.codexActiveAccount', 'imported');
  // Before removal runs (or if it fails), a Codex CLI record must not stay active and block the
  // extension's own sign-in: the first usable account takes over, skipping entries without one.
  assertEqual(await cliManager.getActiveAccountKey(), ownKey, 'an active Codex CLI account yields to the extension sign-in');
  const preRemovalSnapshot = await cliManager.getCredentialSnapshot();
  assertEqual(preRemovalSnapshot.source, 'extensionOAuth', 'the extension sign-in keeps working before Codex CLI credentials are removed');
  assertEqual(preRemovalSnapshot.accountKey, ownKey, 'requests use the extension sign-in, never the Codex CLI account');
  await assertRejects(() => cliManager.switchAccount('imported'), 'a Codex CLI account cannot be made active');
  assertEqual(await cliManager.getActiveAccountKey(), ownKey, 'a refused switch keeps the extension sign-in active');
  assertEqual((await cliManager.listAccounts()).map((account) => account.accountKey).join(','), ownKey, 'Codex CLI accounts are not listed');
  const cliEvents = [];
  cliManager.onDidChangeAuth((event) => cliEvents.push(event.reason));
  assertEqual(await cliManager.removeCodexCliCredentials(), 2, 'imported and file-loaded Codex CLI accounts are removed');
  assertEqual(await cliManager.removeCodexCliCredentials(), 0, 'removal runs only once');
  assertEqual(cliSecrets.has('codexForCopilot.codexAuthAccount.imported'), false, 'the imported Codex CLI credential is deleted');
  assertEqual(cliSecrets.has('codexForCopilot.codexAuthAccount.legacy-acct'), false, 'the file-loaded Codex CLI credential is deleted');
  assertEqual(JSON.parse(cliSecrets.get('codexForCopilot.codexAuthAccounts')).accountKeys.join(','), ownKey, 'only the extension sign-in stays in the account index, without entries that have no credential');
  assertEqual(await cliManager.getActiveAccountKey(), ownKey, 'the extension sign-in becomes the active account');
  assertEqual((await cliManager.getCredentialSnapshot()).source, 'extensionOAuth', 'the remaining account keeps working');
  assertEqual(cliRevokeCalls, 0, 'Codex CLI tokens are never revoked, so the Codex CLI stays signed in');
  assertEqual(cliRefreshCalls, 0, 'Codex CLI tokens are never refreshed');
  assertEqual(cliEvents.join(','), 'signedOut', 'removal tells VS Code the sessions changed');
  cliManager.dispose();

  const lock = new auth.CodexAuthLock({ fsPath: join(tempDir, 'refresh.lock') });
  let activeLocks = 0;
  let maxConcurrentLocks = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => lock.withLock(async () => {
      activeLocks += 1;
      maxConcurrentLocks = Math.max(maxConcurrentLocks, activeLocks);
      await new Promise((resolve) => setTimeout(resolve, 25));
      activeLocks -= 1;
    }))
  );
  assertEqual(maxConcurrentLocks, 1, 'refresh lock serializes concurrent callers');

  let calls = 0;
  const manager = {
    async getCredentialSnapshot() {
      calls += 1;
      return { accessToken: calls === 1 ? 'old-token' : 'new-token', accountId: 'acct_1', accountKey: 'acct_1', revision: calls === 1 ? 'old' : 'new' };
    },
    async getActiveAccountKey() { return 'acct_1'; },
    async recoverFromUnauthorized() {
      calls += 10;
      return { accessToken: 'new-token', accountId: 'acct_1', accountKey: 'acct_1', revision: 'new' };
    }
  };
  const seenAuth = [];
  globalThis.fetch = async (_input, init) => {
    seenAuth.push(init.headers.Authorization);
    return new Response('', { status: seenAuth.length === 1 ? 401 : 200 });
  };
  const response = await auth.codexFetch(manager, 'https://chatgpt.com/backend-api/codex/models', {});
  assertEqual(response.status, 200, '401 retry succeeds');
  assertEqual(JSON.stringify(seenAuth), JSON.stringify(['Bearer old-token', 'Bearer new-token']), 'retry uses refreshed token');

  const legacyAccountCalls = [];
  let legacyAccessCall = 0;
  const legacyCompatibilityManager = {
    async getAccessToken(accountKey) {
      legacyAccountCalls.push(['token', accountKey]);
      legacyAccessCall += 1;
      return legacyAccessCall === 1 ? 'legacy-old-token' : 'legacy-new-token';
    },
    async refreshAfter401(accountKey) {
      legacyAccountCalls.push(['refresh', accountKey]);
    }
  };
  seenAuth.length = 0;
  const legacyResponse = await auth.codexFetch(
    legacyCompatibilityManager,
    'https://chatgpt.com/backend-api/codex/models',
    {},
    globalThis.fetch,
    'legacy-account-a'
  );
  assertEqual(legacyResponse.status, 200, 'legacy 401 retry succeeds');
  assertEqual(JSON.stringify(legacyAccountCalls), JSON.stringify([
    ['token', 'legacy-account-a'],
    ['refresh', 'legacy-account-a'],
    ['token', 'legacy-account-a']
  ]), 'legacy token reads and 401 refresh use the pinned account key');
  assertEqual(JSON.stringify(seenAuth), JSON.stringify(['Bearer legacy-old-token', 'Bearer legacy-new-token']), 'legacy retry uses the refreshed pinned token');
  globalThis.fetch = nativeFetch;

  // Requests may attach ChatGPT credentials only for the official host or a loopback mock
  // (getApiCredentials offers the token to a loopback endpoint only in Test mode).
  for (const endpoint of [
    'https://chatgpt.com/backend-api/codex/responses',
    'https://CHATGPT.com:443/backend-api/wham/usage',
    'wss://chatgpt.com/backend-api/codex/responses',
    'http://127.0.0.1:8080/backend-api/codex/responses',
    'http://localhost/backend-api/codex',
    'http://[::1]:9000/backend-api/codex'
  ]) {
    assertEqual(auth.isChatGptCredentialEndpoint(endpoint), true, `ChatGPT credentials are allowed for ${endpoint}`);
  }
  for (const endpoint of [
    'http://chatgpt.com/backend-api/codex/responses',
    'https://chatgpt.com.attacker.example/backend-api/codex',
    'https://attacker.example/chatgpt.com/backend-api/codex',
    'https://api.chatgpt.com/backend-api/codex',
    'https://chat.openai.com/backend-api/codex',
    'https://chatgpt.com:8443/backend-api/codex',
    'https://user:secret@chatgpt.com/backend-api/codex',
    'ftp://127.0.0.1/backend-api/codex',
    'not a url'
  ]) {
    assertEqual(auth.isChatGptCredentialEndpoint(endpoint), false, `ChatGPT credentials are refused for ${endpoint}`);
  }
  let untrustedTokenReads = 0;
  let untrustedRequests = 0;
  const untrustedManager = {
    async getCredentialSnapshot() {
      untrustedTokenReads += 1;
      return { accessToken: 'chatgpt-token', revision: 'r1' };
    }
  };
  await assertRejects(
    () => auth.codexFetch(untrustedManager, 'https://attacker.example/backend-api/codex/models', {}, async () => {
      untrustedRequests += 1;
      return new Response('');
    }),
    'codexFetch refuses a non-ChatGPT endpoint'
  );
  assertEqual(untrustedTokenReads, 0, 'no ChatGPT token is read for a non-ChatGPT endpoint');
  assertEqual(untrustedRequests, 0, 'no request is sent to a non-ChatGPT endpoint');

  const credentialContext = {
    secrets: { async get(key) { return key === auth.API_KEY_SECRET ? 'sk-saved-key' : undefined; } }
  };
  const credentialManager = {
    async getCredentialSnapshot() {
      return { accessToken: 'chatgpt-token', accountId: 'acct_1', accountKey: 'acct_1', revision: 'r1' };
    }
  };
  configValues.clear();
  assertEqual((await auth.getApiCredentials(credentialContext, credentialManager)).kind, 'codexAccessToken', 'the default endpoint uses ChatGPT credentials');
  configValues.set('baseURL', 'https://attacker.example/backend-api/codex/responses');
  const untrustedFallback = await auth.getApiCredentials(credentialContext, credentialManager);
  assertEqual(untrustedFallback.kind, 'openaiApiKey', 'a non-ChatGPT endpoint falls back to the saved API key');
  assertEqual(untrustedFallback.apiKey, 'sk-saved-key', 'the fallback carries the saved API key, not the ChatGPT token');
  configValues.set('credentialsSource', 'codexAuth');
  assertEqual(await auth.getApiCredentials(credentialContext, credentialManager), undefined, 'the codexAuth source withholds ChatGPT credentials from a non-ChatGPT endpoint');
  assertEqual(auth.missingCredentialsMessage('https://attacker.example/backend-api/codex/responses').includes('https://attacker.example'), true, 'the missing-credentials message names the refused endpoint');
  // A user-configured loopback relay is a custom endpoint: it never receives the signed-in token.
  configValues.set('baseURL', 'http://127.0.0.1:9999/backend-api/codex/responses');
  configValues.set('credentialsSource', 'auto');
  const relayFallback = await auth.getApiCredentials(credentialContext, credentialManager);
  assertEqual(relayFallback.kind, 'openaiApiKey', 'a loopback relay falls back to the saved API key');
  assertEqual(relayFallback.apiKey, 'sk-saved-key', 'a loopback relay never receives the signed-in ChatGPT token');
  configValues.set('credentialsSource', 'codexAuth');
  assertEqual(await auth.getApiCredentials(credentialContext, credentialManager), undefined, 'the codexAuth source withholds ChatGPT credentials from a loopback relay');
  assertEqual(
    auth.missingCredentialsMessage('http://127.0.0.1:9999/backend-api/codex/responses', 'codexAuth').includes('http://127.0.0.1:9999'),
    true,
    'the missing-credentials message names a refused loopback relay instead of asking to sign in'
  );
  const testModeContext = { ...credentialContext, extensionMode: 3 };
  assertEqual((await auth.getApiCredentials(testModeContext, credentialManager)).apiKey, 'chatgpt-token', 'a loopback mock receives the signed-in token only in Test mode');
  configValues.clear();
  for (const endpoint of [
    'https://chatgpt.com/backend-api/codex/responses',
    'wss://chatgpt.com/backend-api/codex/responses',
    new URL('https://chatgpt.com/backend-api/codex/models')
  ]) {
    assertEqual(auth.isOfficialChatGptEndpoint(endpoint), true, `${String(endpoint)} is the official ChatGPT backend`);
  }
  for (const endpoint of [
    'http://127.0.0.1:8080/backend-api/codex/responses',
    'http://localhost/backend-api/codex',
    'http://[::1]:9000/backend-api/codex',
    'http://chatgpt.com/backend-api/codex/responses',
    'https://user:secret@chatgpt.com/backend-api/codex',
    'https://chatgpt.com:8443/backend-api/codex',
    undefined
  ]) {
    assertEqual(auth.isOfficialChatGptEndpoint(endpoint), false, `${String(endpoint)} is not the official ChatGPT backend`);
  }
  assertEqual(
    auth.missingCredentialsMessage('https://attacker.example/backend-api/codex/responses', 'secretStorage').includes('Codex: Set API Key'),
    true,
    'the secretStorage source asks for an API key'
  );
  // The codexAuth source never reads a saved API key, so its messages must not offer one on its own.
  for (const endpoint of ['https://attacker.example/backend-api/codex/responses', auth.DEFAULT_CODEX_BASE_URL]) {
    const codexAuthMessage = auth.missingCredentialsMessage(endpoint, 'codexAuth');
    assertEqual(
      codexAuthMessage.includes('set codexModelProvider.credentialsSource to "auto" and save an API key'),
      true,
      `the codexAuth message for ${endpoint} pairs the API key with a credential source change`
    );
    assertEqual(codexAuthMessage.includes(', or save an API key'), false, `the codexAuth message for ${endpoint} does not offer a saved API key alone`);
    assertEqual(
      auth.missingCredentialsMessage(endpoint, 'auto').includes('save an API key with "Codex: Set API Key"')
        && !auth.missingCredentialsMessage(endpoint, 'auto').includes('credentialsSource'),
      true,
      `the auto message for ${endpoint} offers a saved API key directly`
    );
  }
  for (const endpoint of [null, undefined, 42, {}, { url: 7 }]) {
    assertEqual(auth.isChatGptCredentialEndpoint(endpoint), false, `ChatGPT credentials are refused for ${JSON.stringify(endpoint)}`);
  }
  for (const endpoint of [
    new URL('https://chatgpt.com/backend-api/codex/models'),
    new Request('https://chatgpt.com/backend-api/wham/usage'),
    'ws://127.0.0.1:9000/backend-api/codex/responses',
    'https://127.1/backend-api/codex'
  ]) {
    assertEqual(auth.isChatGptCredentialEndpoint(endpoint), true, `ChatGPT credentials are allowed for ${String(endpoint.url ?? endpoint)}`);
  }
  for (const endpoint of [
    new Request('https://attacker.example/backend-api/wham/usage'),
    'https://chatgpt.com./backend-api/codex',
    'ws://chatgpt.com/backend-api/codex/responses'
  ]) {
    assertEqual(auth.isChatGptCredentialEndpoint(endpoint), false, `ChatGPT credentials are refused for ${String(endpoint.url ?? endpoint)}`);
  }

  for (const endpoint of ['http://127.0.0.1:9999/x', 'http://localhost/x', 'http://[::1]:9000/x', 'ws://127.0.0.1/x']) {
    assertEqual(auth.isLoopbackCredentialEndpoint(endpoint), true, `${endpoint} is a loopback endpoint`);
  }
  for (const endpoint of ['http://127.0.0.1.evil.com/x', 'http://u:p@127.0.0.1/x', 'https://chatgpt.com/backend-api/codex', 'ftp://127.0.0.1/x', 42, undefined]) {
    assertEqual(auth.isLoopbackCredentialEndpoint(endpoint), false, `${String(endpoint)} is not a loopback endpoint`);
  }

  // ~/.codex/auth.json only supplies an OPENAI_API_KEY; the Codex CLI ChatGPT tokens in it are never read.
  const fakeHome = join(tempDir, 'home');
  await mkdir(join(fakeHome, '.codex'), { recursive: true });
  await writeFile(join(fakeHome, '.codex', 'auth.json'), JSON.stringify({
    OPENAI_API_KEY: 'sk-auth-json-key',
    tokens: { access_token: 'auth-json-chatgpt-token', account_id: 'acct_json' }
  }));
  const savedHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = fakeHome;
  process.env.USERPROFILE = fakeHome;
  try {
    const emptySecrets = { secrets: { async get() { return undefined; } } };
    configValues.set('baseURL', 'https://attacker.example/backend-api/codex/responses');
    const authJsonApiKey = await auth.getApiCredentials(emptySecrets, undefined);
    assertEqual(authJsonApiKey?.kind, 'openaiApiKey', 'auth.json OPENAI_API_KEY is still used for a custom endpoint');
    assertEqual(authJsonApiKey?.apiKey, 'sk-auth-json-key', 'the custom endpoint receives the API key, not the auth.json ChatGPT token');
    configValues.clear();
    const defaultEndpointCredentials = await auth.getApiCredentials(emptySecrets, undefined);
    assertEqual(defaultEndpointCredentials?.kind, 'openaiApiKey', 'the default endpoint never uses the Codex CLI ChatGPT token from auth.json');
    assertEqual(defaultEndpointCredentials?.apiKey, 'sk-auth-json-key', 'the default endpoint uses the auth.json OPENAI_API_KEY');
    configValues.set('baseURL', 'http://127.0.0.1:9999/backend-api/codex/responses');
    const testModeSecrets = { ...emptySecrets, extensionMode: 3 };
    assertEqual((await auth.getApiCredentials(testModeSecrets, undefined))?.apiKey, 'sk-auth-json-key', 'even the extension tests never read the Codex CLI access token');
    process.env[auth.TEST_ACCESS_TOKEN_ENV] = 'test-access-token';
    const relayCredentials = await auth.getApiCredentials(emptySecrets, undefined);
    assertEqual(relayCredentials?.apiKey, 'sk-auth-json-key', 'a user-configured loopback relay never receives the test access token');
    const loopbackCredentials = await auth.getApiCredentials(testModeSecrets, undefined);
    assertEqual(loopbackCredentials?.kind, 'codexAccessToken', 'the Extension Host test token is used against a loopback mock');
    assertEqual(loopbackCredentials?.apiKey, 'test-access-token', 'the Extension Host test token comes from its variable');
    configValues.clear();
    assertEqual((await auth.getApiCredentials(testModeSecrets, undefined))?.kind, 'openaiApiKey', 'test mode alone never sends the test access token to OpenAI');
    delete process.env[auth.TEST_ACCESS_TOKEN_ENV];

    await writeFile(join(fakeHome, '.codex', 'auth.json'), JSON.stringify({
      tokens: { access_token: 'auth-json-chatgpt-token', account_id: 'acct_json' }
    }));
    configValues.clear();
    assertEqual(await auth.getApiCredentials(emptySecrets, undefined), undefined, 'Codex CLI ChatGPT tokens alone never become credentials for OpenAI');
  } finally {
    configValues.clear();
    for (const [key, value] of Object.entries(savedHome)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }

  // Routing and identity settings must not be settable from workspace, folder, or remote settings.
  const manifest = JSON.parse(await readFile(join(process.cwd(), 'package.json'), 'utf8'));
  const manifestSettings = manifest.contributes.configuration.properties ?? Object.assign({}, ...manifest.contributes.configuration.map((section) => section.properties));
  for (const name of [
    'baseURL',
    'credentialsSource',
    'headerOverrides',
    'clientMetadataOverrides',
    'turnMetadataOverrides',
    'omitGeneratedHeaders',
    'allowUnsafeProtocolOverrides',
    'protocolProfile',
    'requestIdentityProfile',
    'customRequestIdentity',
    'clientVersion'
  ]) {
    assertEqual(manifestSettings[`codexModelProvider.${name}`]?.scope, 'application', `codexModelProvider.${name} is an application-scoped setting`);
  }
  const manifestAuthProvider = manifest.contributes.authentication.find((provider) => provider.id === auth.CODEX_AUTHENTICATION_PROVIDER_ID);
  assertEqual(manifestAuthProvider?.authorizationServerGlobs, undefined, 'the authentication provider is not offered to MCP authorization servers');

  const pkce = auth.generateCodexPkce();
  assertEqual(pkce.verifier.length >= 43, true, 'PKCE verifier has RFC-compliant length');
  assertEqual(pkce.challenge.length >= 43, true, 'PKCE challenge has RFC-compliant length');
  assertEqual(auth.statesMatch(pkce.state, pkce.state), true, 'PKCE state matches itself');
  assertEqual(auth.statesMatch(pkce.state, 'incorrect'), false, 'PKCE state rejects mismatch');
  const oauth = new auth.CodexOAuthClient(async () => new Response(JSON.stringify({ id_token: futureToken, access_token: 'access', refresh_token: 'refresh' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  const url = new URL(oauth.createAuthorizationUrl('http://localhost:1455/auth/callback', pkce.verifier, pkce.challenge, pkce.state));
  assertEqual(url.origin + url.pathname, 'https://auth.openai.com/oauth/authorize', 'authorization URL matches Codex OAuth endpoint');
  assertEqual(url.searchParams.get('scope'), 'openid profile email offline_access api.connectors.read api.connectors.invoke', 'authorization URL matches Codex OAuth scopes');
  assertEqual(url.searchParams.get('code_challenge_method'), 'S256', 'authorization URL uses PKCE S256');
  assertEqual(url.searchParams.get('state'), pkce.state, 'authorization URL includes state');

  const callbackPort = await findAvailablePort();
  const loopbackClient = {
    createAuthorizationUrl(redirectUri, _verifier, _challenge, state) {
      const callback = new URL(redirectUri);
      callback.searchParams.set('state', state);
      return callback.toString();
    },
    async exchangeAuthorizationCode(code) {
      assertEqual(code, 'authorization-code', 'IPv6 callback authorization code');
      return { id_token: futureToken, access_token: 'access', refresh_token: 'refresh' };
    }
  };
  const loopbackStages = [];
  let callbackConnection;
  let credentialsPersisted = false;
  let callbackPromise;
  const loopbackTokens = await auth.signInWithLoopback(loopbackClient, async (redirectUri) => {
    const callback = new URL(redirectUri);
    callbackPromise = fetch(`http://127.0.0.1:${callback.port}${callback.pathname}?code=authorization-code&state=${callback.searchParams.get('state')}`).then(async (response) => {
      callbackConnection = response.headers.get('connection');
      assertEqual(response.status, 200, 'callback reports success after credentials are persisted');
      assertEqual(credentialsPersisted, true, 'callback success waits for credential persistence');
    });
    return true;
  }, { loopbackPorts: [callbackPort], callbackPath: '/auth/callback' }, (stage) => loopbackStages.push(stage), async () => {
    credentialsPersisted = true;
  });
  await callbackPromise;
  assertEqual(loopbackTokens.access_token, 'access', 'loopback callback completes OAuth sign-in');
  assertEqual(callbackConnection, 'close', 'callback response closes the browser connection');
  assertEqual(loopbackStages.at(-1), 'completed', 'loopback sign-in completes before server cleanup');

  const failedCallbackPort = await findAvailablePort();
  let failedCallbackPromise;
  const failedLoopbackClient = {
    createAuthorizationUrl: loopbackClient.createAuthorizationUrl,
    async exchangeAuthorizationCode() {
      throw new Error('token exchange failed');
    }
  };
  await assertRejects(() => auth.signInWithLoopback(failedLoopbackClient, async (redirectUri) => {
    const callback = new URL(redirectUri);
    failedCallbackPromise = fetch(`http://127.0.0.1:${callback.port}${callback.pathname}?code=authorization-code&state=${callback.searchParams.get('state')}`).then((response) => {
      assertEqual(response.status, 500, 'callback reports token exchange failure');
    });
    return true;
  }, { loopbackPorts: [failedCallbackPort], callbackPath: '/auth/callback' }), 'token exchange failure rejects loopback sign-in');
  await failedCallbackPromise;

  const blockedPort = await findAvailablePort();
  let forwardedPort = await findAvailablePort();
  while (forwardedPort === blockedPort) forwardedPort = await findAvailablePort();
  const forwardAttempts = [];
  const remoteTokens = await auth.signInWithLoopback(loopbackClient, async (authorizationUrl) => {
    const callback = new URL(authorizationUrl);
    assertEqual(callback.origin, `http://localhost:${forwardedPort}`, 'OAuth keeps the registered localhost redirect on the forwarded port');
    assertEqual(forwardAttempts.length, 2, 'browser opens only after a compatible callback is available');
    callback.hostname = '127.0.0.1';
    callback.searchParams.set('code', 'authorization-code');
    void fetch(callback);
    return true;
  }, { loopbackPorts: [blockedPort, forwardedPort], callbackPath: '/auth/callback' }, undefined, undefined, async (uri) => {
    const callback = new URL(uri);
    forwardAttempts.push(callback.port);
    return callback.port === String(blockedPort) ? 'https://forwarded.invalid/auth/callback' : uri;
  });
  assertEqual(remoteTokens.access_token, 'access', 'remote browser callback completes sign-in');
  let openedWithInvalidTunnel = false;
  let unavailableError;
  try {
    await auth.signInWithLoopback(loopbackClient, async () => {
      openedWithInvalidTunnel = true;
      return true;
    }, { loopbackPorts: [blockedPort], callbackPath: '/auth/callback' }, undefined, undefined, async () => 'https://forwarded.invalid/auth/callback');
  } catch (error) {
    unavailableError = error;
  }
  assertEqual(unavailableError instanceof auth.LoopbackUnavailableError, true, 'incompatible forwarding is eligible for Device Code fallback');
  assertEqual(openedWithInvalidTunnel, false, 'no browser is opened for an unusable remote callback');

  const device = { device_auth_id: 'device', user_code: 'CODE', verification_uri: 'https://auth.openai.com/codex/device', interval: 5 };
  let dismissDevicePrompt;
  onInformationMessage = () => new Promise((resolve) => { dismissDevicePrompt = resolve; });
  const deviceTokens = await auth.signInWithDeviceCode({
    async requestDeviceCode() { return device; },
    async pollDeviceCode() { return { authorization_code: 'authorized', code_verifier: 'verifier' }; },
    async exchangeAuthorizationCode() { return { access_token: 'device-access' }; }
  });
  assertEqual(deviceTokens.access_token, 'device-access', 'manual browser authorization completes while the VS Code prompt is open');
  dismissDevicePrompt();
  onInformationMessage = async () => undefined;

  let startPolling;
  const polling = new Promise((resolve) => { startPolling = resolve; });
  const cancelledLogin = auth.signInWithDeviceCode({
    async requestDeviceCode() { return device; },
    async pollDeviceCode(_deviceId, _code, signal) {
      startPolling();
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    }
  });
  await polling;
  cancelDeviceLogin();
  await assertRejects(() => cancelledLogin, 'cancelling Device Code sign-in aborts an in-flight poll');

  const throttledClient = new auth.CodexOAuthClient(async () => new Response('{}', { status: 429, headers: { 'Retry-After': '12' } }));
  const throttle = await throttledClient.pollDeviceCode('device', 'CODE').catch((error) => error);
  assertEqual(throttle instanceof auth.DeviceCodeRetryableError, true, 'device polling recognizes a retryable service response');
  assertEqual(throttle.retryAfterMs, 12_000, 'device polling preserves the server retry delay');

  const authChanges = new EventEmitter();
  let signedInSnapshot;
  const fakeAuthManager = {
    credentialSnapshotCalls: 0,
    storedCredentialSnapshotCalls: 0,
    onDidChangeAuth: authChanges.event,
    async getStatus() {
      return signedInSnapshot
        ? { authenticated: true, email: 'user@example.com' }
        : { authenticated: false };
    },
    async listAccounts() {
      return signedInSnapshot
        ? [{ accountKey: 'acct_1', source: 'extensionOAuth', email: 'user@example.com', accountId: signedInSnapshot.accountId, isActive: true, reauthRequired: false }]
        : [];
    },
    async getActiveAccountKey() { return signedInSnapshot ? 'acct_1' : undefined; },
    async getCredentialSnapshot() {
      this.credentialSnapshotCalls += 1;
      if (!signedInSnapshot) {
        throw new Error('not signed in');
      }
      return signedInSnapshot;
    },
    async getStoredCredentialSnapshot() {
      this.storedCredentialSnapshotCalls += 1;
      if (!signedInSnapshot) {
        throw new Error('not signed in');
      }
      return signedInSnapshot;
    },
    async signInWithBrowser() {
      signedInSnapshot = {
        source: 'extensionOAuth',
        accessToken: 'initial-access-token',
        accountId: 'acct_1',
        revision: 'first',
        refreshable: true
      };
      authChanges.fire({ reason: 'signedIn' });
    },
    async signOut() {
      signedInSnapshot = undefined;
      authChanges.fire({ reason: 'signedOut' });
    }
  };
  const authenticationProvider = new auth.CodexAuthenticationProvider(fakeAuthManager);
  const sessionChanges = [];
  authenticationProvider.onDidChangeSessions((event) => sessionChanges.push(event));
  assertEqual((await authenticationProvider.getSessions(undefined, {})).length, 0, 'unauthenticated provider has no sessions');
  const session = await authenticationProvider.createSession(['openid'], {});
  await flushEvents();
  assertEqual(session.account.id, 'acct_1', 'session uses Codex account ID');
  assertEqual(session.accessToken.includes('initial-access-token'), false, 'the created session does not expose the access token');
  assertEqual(fakeAuthManager.credentialSnapshotCalls, 0, 'session enumeration avoids refresh-capable credential reads');
  assertEqual(fakeAuthManager.storedCredentialSnapshotCalls > 0, true, 'session enumeration reads stored credential snapshots');
  assertEqual(sessionChanges[0].added[0].id, session.id, 'sign-in adds a VS Code session');
  signedInSnapshot = { ...signedInSnapshot, accessToken: 'refreshed-access-token', revision: 'second' };
  authChanges.fire({ reason: 'tokensRefreshed' });
  await flushEvents();
  assertEqual(sessionChanges[1].changed[0].id, session.id, 'token refresh updates the VS Code session');
  assertEqual(sessionChanges[1].changed[0].accessToken.includes('refreshed-access-token'), false, 'the refreshed session does not expose the access token');
  assertEqual(sessionChanges[1].changed[0].accessToken === session.accessToken, false, 'the refreshed session placeholder changes with the credential revision');
  assertEqual(sessionChanges[1].changed[0].accessToken, auth.CODEX_SESSION_TOKEN_PREFIX + 'second', 'the refreshed session placeholder names the new credential revision');
  authChanges.fire({ reason: 'activeAccountChanged' });
  await flushEvents();
  assertEqual(sessionChanges.length, 2, 'an auth event without a credential change does not report a changed session');
  await authenticationProvider.removeSession(session.id);
  await flushEvents();
  assertEqual(sessionChanges[2].removed[0].id, session.id, 'sign-out removes the VS Code session');
  await assertRejects(() => authenticationProvider.createSession(['unsupported-scope'], {}), 'unsupported authentication scope rejected');
  authenticationProvider.dispose();

  console.log('Smoke test passed: multi-owner sign-in, Codex CLI credential removal, PKCE, loopback completion, JWT parsing, refresh decisions, 401 retry, and VS Code authentication sessions are correct.');
} finally {
  Module._load = moduleLoad;
  await rm(tempDir, { recursive: true, force: true });
}

function jwt(payload) {
  return ['header', Buffer.from(JSON.stringify(payload)).toString('base64url'), 'signature'].join('.');
}

function accountTokens(userId, accountId, email, accessToken) {
  return {
    id_token: jwt({
      'https://api.openai.com/auth': { chatgpt_user_id: userId, chatgpt_account_id: accountId },
      'https://api.openai.com/profile': { email }
    }),
    access_token: accessToken,
    refresh_token: `${userId}-${accountId}-refresh`,
    account_id: accountId
  };
}

function createSignedInManager(authApi, secrets) {
  return new authApi.CodexAuthManager(
    new authApi.CodexSecretStore({
      async get(key) { return secrets.get(key); },
      async store(key, value) { secrets.set(key, value); },
      async delete(key) { secrets.delete(key); }
    }),
    () => ({ async withLock(callback) { return callback(); } }),
    { async refresh() { throw new Error('multi-account test credentials must not refresh'); }, async revoke() {} }
  );
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

async function assertRejects(fn, label) {
  try {
    await fn();
  } catch {
    return;
  }
  throw new Error(`${label}: expected rejection`);
}

async function flushEvents() {
  await new Promise((resolve) => setImmediate(resolve));
}

async function findAvailablePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1').once('listening', resolve).once('error', reject));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}
