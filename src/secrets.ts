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
  // ChatGPT tokens are never offered for an endpoint they must not reach; API keys are unaffected.
  const allowChatGptTokens = isChatGptCredentialEndpoint(config.get<unknown>('baseURL', DEFAULT_CODEX_BASE_URL));

  if (credentialSource === 'secretStorage') {
    return readSecretStorageCredentials(context);
  }

  if (credentialSource === 'codexAuth') {
    return readCodexAuthCredentials(authManager, allowChatGptTokens);
  }

  const codexCredentials = await readCodexAuthCredentials(authManager, allowChatGptTokens);
  if (codexCredentials) {
    return codexCredentials;
  }

  return readSecretStorageCredentials(context);
}

export type CredentialSource = 'auto' | 'codexAuth' | 'secretStorage';

/**
 * ChatGPT account tokens are bearer credentials for the user's ChatGPT plan.
 * They may only be sent to the official ChatGPT host over HTTPS, or to a
 * loopback address (local mocks and tooling never leave this machine).
 */
const CHATGPT_CREDENTIAL_HOSTS = new Set(['chatgpt.com']);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export class ChatGptCredentialEndpointError extends Error {
  constructor(readonly endpoint: string) {
    super(chatGptCredentialEndpointMessage(endpoint));
    this.name = 'ChatGptCredentialEndpointError';
  }
}

/** Accepts any value (settings may hold non-strings) and fails closed. */
export function isChatGptCredentialEndpoint(endpoint: unknown): boolean {
  const url = parseEndpoint(endpoint);
  if (!url || url.username || url.password) {
    return false;
  }
  const hostname = url.hostname.toLowerCase();
  if (LOOPBACK_HOSTS.has(hostname)) {
    return ['https:', 'http:', 'wss:', 'ws:'].includes(url.protocol);
  }
  return (url.protocol === 'https:' || url.protocol === 'wss:')
    && CHATGPT_CREDENTIAL_HOSTS.has(hostname)
    && (url.port === '' || url.port === '443');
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
  return isChatGptCredentialEndpoint(baseURL)
    ? 'Codex credentials are missing. Run "Codex for Copilot: Sign in with ChatGPT".'
    : chatGptCredentialEndpointMessage(describeEndpoint(baseURL), apiKeyAdviceFor(credentialSource));
}

/** The codexAuth source never reads a key saved with "Codex: Set API Key", so saving one alone cannot help. */
function apiKeyAdviceFor(credentialSource: CredentialSource): string {
  return credentialSource === 'codexAuth'
    ? 'set codexModelProvider.credentialsSource to "auto" and save an API key with "Codex: Set API Key"'
    : 'save an API key with "Codex: Set API Key"';
}

function chatGptCredentialEndpointMessage(endpoint: string, apiKeyAdvice = apiKeyAdviceFor('auto')): string {
  return `ChatGPT credentials are only sent to https://chatgpt.com (or a local loopback test server), but codexModelProvider.baseURL points to ${endpoint}. `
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

async function readCodexAuthCredentials(authManager: CodexAuthManager | undefined, allowChatGptTokens: boolean): Promise<ApiCredentials | undefined> {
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
      // Fall through to legacy file-based discovery for backwards compatibility.
    }
  }

  try {
    const authPath = join(homedir(), '.codex', 'auth.json');
    const raw = await readFile(authPath, 'utf8');
    const auth = JSON.parse(raw) as {
      OPENAI_API_KEY?: unknown;
      tokens?: {
        access_token?: unknown;
        account_id?: unknown;
      };
    };

    if (allowChatGptTokens && typeof auth.tokens?.access_token === 'string' && auth.tokens.access_token.trim()) {
      const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
      if (typeof auth.tokens.account_id === 'string' && auth.tokens.account_id.trim()) {
        headers['ChatGPT-Account-ID'] = auth.tokens.account_id.trim();
      }

      return {
        apiKey: auth.tokens.access_token.trim(),
        headers,
        source: 'codexAuth',
        kind: 'codexAccessToken',
        omitMaxOutputTokens: true
      };
    }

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
