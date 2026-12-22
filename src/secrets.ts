import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { CodexAuthManager } from './auth/codexAuthManager';

export const API_KEY_SECRET = 'codexModelProvider.apiKey';
export const DEFAULT_USER_AGENT = 'local.codex-for-copilot Codex for Copilot';
export const DEFAULT_CODEX_BASE_URL = 'https://chatgpt.com/backend-api/codex/responses';

export interface ApiCredentials {
  apiKey: string;
  headers: Record<string, string>;
  source: 'secretStorage' | 'codexAuth';
  authManager?: CodexAuthManager;
  /** Codex account the credentials belong to (SecretStore account key). */
  accountKey?: string;
  kind: 'codexAccessToken' | 'openaiApiKey';
  omitMaxOutputTokens: boolean;
}

export async function getApiKey(context: vscode.ExtensionContext, authManager?: CodexAuthManager): Promise<string | undefined> {
  return (await getApiCredentials(context, authManager))?.apiKey;
}

export async function getApiCredentials(context: vscode.ExtensionContext, authManager?: CodexAuthManager): Promise<ApiCredentials | undefined> {
  const config = vscode.workspace.getConfiguration('codexModelProvider');
  const credentialSource = config.get<CredentialSource>('credentialsSource', 'auto');
  const baseURL = config.get<unknown>('baseURL', DEFAULT_CODEX_BASE_URL);
  // A loopback mock qualifies only in ExtensionMode.Test. A user-configured local relay never
  // receives a ChatGPT token, and the Extension Host test token never reaches OpenAI.
  const allowTestEndpoint = isExtensionTestMode(context) && isLoopbackCredentialEndpoint(baseURL);
  // Signed-in ChatGPT tokens are offered only for the official backend; API keys are unaffected.
  const allowChatGptTokens = isOfficialChatGptEndpoint(baseURL) || allowTestEndpoint;

  if (credentialSource === 'secretStorage') {
    return readSecretStorageCredentials(context);
  }

  if (credentialSource === 'codexAuth') {
    return readCodexAuthCredentials(authManager, allowChatGptTokens, allowTestEndpoint);
  }

  const codexCredentials = await readCodexAuthCredentials(authManager, allowChatGptTokens, allowTestEndpoint);
  if (codexCredentials) {
    return codexCredentials;
  }

  return readSecretStorageCredentials(context);
}

export type CredentialSource = 'auto' | 'codexAuth' | 'secretStorage';

/**
 * ChatGPT account tokens are bearer credentials for the user's ChatGPT plan.
 * getApiCredentials offers them only for the official ChatGPT host over HTTPS
 * (or a loopback mock in ExtensionMode.Test); requests are checked again before
 * a token is attached.
 */
const CHATGPT_CREDENTIAL_HOSTS = new Set(['chatgpt.com']);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export class ChatGptCredentialEndpointError extends Error {
  constructor(readonly endpoint: string) {
    super(chatGptCredentialEndpointMessage(endpoint));
    this.name = 'ChatGptCredentialEndpointError';
  }
}

/** The official ChatGPT backend over HTTPS. Accepts any value (settings may hold non-strings) and fails closed. */
export function isOfficialChatGptEndpoint(endpoint: unknown): boolean {
  const url = parseCredentialEndpoint(endpoint);
  return Boolean(url
    && (url.protocol === 'https:' || url.protocol === 'wss:')
    && CHATGPT_CREDENTIAL_HOSTS.has(url.hostname.toLowerCase())
    && (url.port === '' || url.port === '443'));
}

/**
 * Request-time check before a ChatGPT token is attached: the official backend, or a loopback
 * mock. Loopback stays allowed here for local tests that call the transports directly; which
 * endpoints get a token at all is decided by getApiCredentials.
 */
export function isChatGptCredentialEndpoint(endpoint: unknown): boolean {
  return isOfficialChatGptEndpoint(endpoint) || isLoopbackCredentialEndpoint(endpoint);
}

/** ExtensionMode.Test, compared by value so lightweight test doubles of `vscode` need no enum. */
function isExtensionTestMode(context: vscode.ExtensionContext): boolean {
  return context.extensionMode === (vscode.ExtensionMode?.Test ?? 3);
}

/** Fake ChatGPT access token the Extension Host test passes to the extension for its loopback mock. */
export const TEST_ACCESS_TOKEN_ENV = 'CODEX_FOR_COPILOT_TEST_ACCESS_TOKEN';

/** Loopback endpoints (local mocks and tooling) that never leave this machine. */
export function isLoopbackCredentialEndpoint(endpoint: unknown): boolean {
  const url = parseCredentialEndpoint(endpoint);
  return Boolean(url
    && LOOPBACK_HOSTS.has(url.hostname.toLowerCase())
    && ['https:', 'http:', 'wss:', 'ws:'].includes(url.protocol));
}

/** Throws before a ChatGPT token can be attached to a request for a disallowed endpoint. */
export function assertChatGptCredentialEndpoint(endpoint: unknown): void {
  if (!isChatGptCredentialEndpoint(endpoint)) {
    throw new ChatGptCredentialEndpointError(describeEndpoint(endpoint));
  }
}

/** Message for a request that found no usable credentials for the configured endpoint and source. */
export function missingCredentialsMessage(baseURL: unknown, credentialSource: CredentialSource = 'auto'): string {
  if (credentialSource === 'secretStorage') {
    return 'No API key is saved. Run "Codex: Set API Key", or change codexModelProvider.credentialsSource.';
  }
  const apiKeyAdvice = apiKeyAdviceFor(credentialSource);
  return isOfficialChatGptEndpoint(baseURL)
    ? `Codex credentials are missing. Run "Codex for Copilot: Sign in with ChatGPT", or ${apiKeyAdvice}.`
    : chatGptCredentialEndpointMessage(describeEndpoint(baseURL), apiKeyAdvice);
}

/** The codexAuth source never reads a key saved with "Codex: Set API Key", so saving one alone cannot help. */
function apiKeyAdviceFor(credentialSource: CredentialSource): string {
  return credentialSource === 'codexAuth'
    ? 'set codexModelProvider.credentialsSource to "auto" and save an API key with "Codex: Set API Key"'
    : 'save an API key with "Codex: Set API Key"';
}

function chatGptCredentialEndpointMessage(endpoint: string, apiKeyAdvice = apiKeyAdviceFor('auto')): string {
  return `ChatGPT credentials are only sent to https://chatgpt.com, but codexModelProvider.baseURL points to ${endpoint}. `
    + `Restore the default backend URL, use the http.proxy setting for network proxies, or ${apiKeyAdvice} for a custom endpoint.`;
}

function parseEndpoint(endpoint: unknown): URL | undefined {
  try {
    const raw = endpoint instanceof URL
      ? endpoint.href
      : typeof endpoint === 'string'
        ? endpoint
        : typeof (endpoint as { url?: unknown } | null)?.url === 'string'
          ? (endpoint as { url: string }).url
          : undefined;
    return raw === undefined ? undefined : new URL(raw.trim());
  } catch {
    return undefined;
  }
}

/** An endpoint that may receive credentials: a URL with user info never qualifies. */
function parseCredentialEndpoint(endpoint: unknown): URL | undefined {
  const url = parseEndpoint(endpoint);
  return url && !url.username && !url.password ? url : undefined;
}

function describeEndpoint(endpoint: unknown): string {
  const url = parseEndpoint(endpoint);
  return url ? `${url.protocol}//${url.host}` : 'an invalid URL';
}

export async function setApiKey(context: vscode.ExtensionContext, apiKey: string): Promise<void> {
  await context.secrets.store(API_KEY_SECRET, apiKey);
}

export async function clearApiKey(context: vscode.ExtensionContext): Promise<void> {
  await context.secrets.delete(API_KEY_SECRET);
}

async function readCodexAuthCredentials(
  authManager: CodexAuthManager | undefined,
  allowChatGptTokens: boolean,
  allowTestAccessToken: boolean
): Promise<ApiCredentials | undefined> {
  if (authManager && allowChatGptTokens) {
    try {
      const snapshot = await authManager.getCredentialSnapshot();
      const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
      if (snapshot.accountId?.trim()) {
        headers['ChatGPT-Account-ID'] = snapshot.accountId.trim();
      }
      return {
        apiKey: snapshot.accessToken,
        headers,
        source: 'codexAuth',
        authManager,
        accountKey: snapshot.accountKey,
        kind: 'codexAccessToken',
        omitMaxOutputTokens: true
      };
    } catch {
      // No usable ChatGPT sign-in; fall through to an API key.
    }
  }

  const testAccessToken = allowTestAccessToken ? process.env[TEST_ACCESS_TOKEN_ENV]?.trim() : undefined;
  if (testAccessToken) {
    return {
      apiKey: testAccessToken,
      headers: { 'User-Agent': DEFAULT_USER_AGENT },
      source: 'codexAuth',
      kind: 'codexAccessToken',
      omitMaxOutputTokens: true
    };
  }

  // ~/.codex/auth.json only supplies the user's own OPENAI_API_KEY. The ChatGPT tokens the
  // Codex CLI keeps there were issued to that app and are never read.
  try {
    const authPath = join(homedir(), '.codex', 'auth.json');
    const raw = await readFile(authPath, 'utf8');
    const auth = JSON.parse(raw) as { OPENAI_API_KEY?: unknown };

    // An API key in auth.json is the user's own OpenAI key, usable with any endpoint.
    if (typeof auth.OPENAI_API_KEY === 'string' && auth.OPENAI_API_KEY.trim()) {
      return {
        apiKey: auth.OPENAI_API_KEY.trim(),
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        source: 'codexAuth',
        kind: 'openaiApiKey',
        omitMaxOutputTokens: false
      };
    }
  } catch {
    return undefined;
  }

  return undefined;
}

async function readSecretStorageCredentials(context: vscode.ExtensionContext): Promise<ApiCredentials | undefined> {
  const stored = await context.secrets.get(API_KEY_SECRET);
  if (stored?.trim()) {
    return {
      apiKey: stored.trim(),
      headers: { 'User-Agent': DEFAULT_USER_AGENT },
      source: 'secretStorage',
      kind: 'openaiApiKey',
      omitMaxOutputTokens: false
    };
  }

  return undefined;
}

/** Build Codex access-token credentials for one account, refreshing that account's token if needed. */
export async function getCodexCredentialsForAccount(authManager: CodexAuthManager, accountKey: string, refresh = true): Promise<ApiCredentials | undefined> {
  try {
    const snapshot = refresh
      ? await authManager.getCredentialSnapshot(accountKey)
      : await authManager.getStoredCredentialSnapshot(accountKey);
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    if (snapshot.accountId?.trim()) {
      headers['ChatGPT-Account-ID'] = snapshot.accountId.trim();
    }
    return {
      apiKey: snapshot.accessToken,
      headers,
      source: 'codexAuth',
      ...(refresh ? { authManager } : {}),
      accountKey,
      kind: 'codexAccessToken',
      omitMaxOutputTokens: true
    };
  } catch {
    return undefined;
  }
}
