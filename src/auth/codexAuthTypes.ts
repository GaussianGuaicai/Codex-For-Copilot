export type CodexCredentialSource = 'extensionOAuth';

export interface CodexTokenData {
  id_token: string;
  access_token: string;
  refresh_token: string;
  account_id?: string;
}

export interface ExtensionOAuthCredentialRecord {
  schemaVersion: 2;
  source: 'extensionOAuth';
  revision: string;
  tokens: CodexTokenData;
  email?: string;
  accessTokenExpiresAt?: number;
  lastRefreshAt: string;
}

export type CodexCredentialRecord = ExtensionOAuthCredentialRecord;

export interface CodexCredentialSnapshot {
  source: CodexCredentialSource | 'openaiApiKey';
  accessToken: string;
  accountId?: string;
  accountKey?: string;
  expiresAt?: number;
  revision: string;
  refreshable: boolean;
}

export interface CodexAuthStatus {
  authenticated: boolean;
  accountKey?: string;
  source?: CodexCredentialSource;
  email?: string;
  accountId?: string;
  accessTokenExpiresAt?: number;
  lastRefresh?: string;
  reauthRequired?: boolean;
}

/** Fine-grained auth change reasons, carrying the account and credential revision affected. */
export type CodexAuthChangeReason = 'signedIn' | 'tokensRefreshed' | 'reauthRequired' | 'signedOut' | 'activeAccountChanged';
export interface CodexAuthChangeEvent { reason: CodexAuthChangeReason; accountKey?: string; revision?: string; }

export class AuthRequiredError extends Error {
  constructor(message = 'Sign in with ChatGPT or configure an API key.') { super(message); this.name = 'AuthRequiredError'; }
}
export class ReauthRequiredError extends Error {
  constructor(message = 'ChatGPT credentials expired or were revoked. Please sign in again.') { super(message); this.name = 'ReauthRequiredError'; }
}
export class TokenRefreshError extends Error {
  constructor(message: string, public readonly permanent: boolean, public readonly status?: number, public readonly errorCode?: string) {
    super(message); this.name = 'TokenRefreshError';
  }
}
