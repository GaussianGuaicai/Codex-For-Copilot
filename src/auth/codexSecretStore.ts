import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import { identityForCredential, isSameCodexAccountOwner } from './codexAccountIdentity';
import { decodeJwtPayload } from './codexJwt';
import type { CodexCredentialRecord } from './codexAuthTypes';

/** Legacy single-account secret key, kept for first-run migration and Codex CLI credential removal. */
export const CODEX_AUTH_SECRET_KEY = 'codexForCopilot.codexAuthBundle';
const ACCOUNTS_INDEX_SECRET_KEY = 'codexForCopilot.codexAuthAccounts';
const ACTIVE_ACCOUNT_SECRET_KEY = 'codexForCopilot.codexActiveAccount';
const ACCOUNT_SECRET_PREFIX = 'codexForCopilot.codexAuthAccount.';

/** Value persisted in the accounts index secret. */
interface AccountsIndex {
  accountKeys: string[];
  activeAccountKey?: string;
}

/** Stores Codex credentials across multiple accounts plus a pointer to the active one. */
export class CodexSecretStore {
  constructor(private readonly secrets: vscode.SecretStorage) {}

  /** List every stored account key. Migration from the legacy single record is performed on first access. */
  async listAccountKeys(): Promise<string[]> {
    await this.migrateLegacyIfNeeded();
    return (await this.readIndex()).accountKeys;
  }

  /**
   * The active account key, falling back to the first account with a usable credential. Index
   * entries without one (missing, or Codex CLI records awaiting removal) are never active.
   */
  async getActiveAccountKey(): Promise<string | undefined> {
    await this.migrateLegacyIfNeeded();
    const index = await this.readIndex();
    const requested = index.activeAccountKey;
    if (requested && await this.hasCredential(requested)) {
      return requested;
    }
    for (const accountKey of index.accountKeys) {
      if (await this.hasCredential(accountKey)) {
        await this.writeIndex({ accountKeys: index.accountKeys, activeAccountKey: accountKey });
        return accountKey;
      }
    }
    return undefined;
  }

  async setActiveAccountKey(accountKey: string): Promise<void> {
    await this.migrateLegacyIfNeeded();
    if (!await this.hasCredential(accountKey)) throw new Error(`Unknown Codex account: ${accountKey}`);
    const index = await this.readIndex();
    await this.writeIndex({ accountKeys: index.accountKeys, activeAccountKey: accountKey });
  }

  // ------------------------------------------------------------------
  // Per-account credential access
  // ------------------------------------------------------------------

  async getCredential(accountKey?: string): Promise<CodexCredentialRecord | undefined> {
    const key = accountKey ?? await this.getActiveAccountKey();
    if (!key) return undefined;
    const raw = await this.secrets.get(this.accountKeyFor(key));
    return raw ? parseCredential(raw) : undefined;
  }

  /** Persist a refreshable record, reusing a verified owner slot or allocating a local opaque key. */
  async setCredential(record: CodexCredentialRecord, accountKey?: string): Promise<string> {
    await this.migrateLegacyIfNeeded();
    const key = accountKey ?? await this.findAccountKeyFor(record) ?? `account-${randomUUID()}`;
    await this.secrets.store(this.accountKeyFor(key), JSON.stringify(record));
    await this.addToIndex(key);
    return key;
  }

  async deleteCredential(accountKey?: string): Promise<void> {
    const key = accountKey ?? await this.getActiveAccountKey();
    if (!key) return;
    await this.secrets.delete(this.accountKeyFor(key));
    const index = await this.readIndex();
    const accountKeys = index.accountKeys.filter((k) => k !== key);
    const activeAccountKey = index.activeAccountKey === key ? accountKeys[0] : index.activeAccountKey;
    await this.writeIndex({ accountKeys, activeAccountKey });
  }

  /** Whether the account holds a credential this extension can use, not merely a stored secret. */
  async hasCredential(accountKey: string): Promise<boolean> {
    return (await this.getCredential(accountKey)) !== undefined;
  }

  /**
   * Delete stored copies of credentials issued to the Codex CLI: accounts imported from its
   * auth.json, access tokens loaded from that file, and a pre-account-index auth.json bundle.
   * They are never revoked, because the tokens belong to the Codex CLI. Returns how many were removed.
   */
  async removeCodexCliCredentials(): Promise<number> {
    let removed = 0;
    const legacyRaw = await this.secrets.get(CODEX_AUTH_SECRET_KEY);
    if (legacyRaw !== undefined && isCodexCliCredential(legacyRaw)) {
      await this.secrets.delete(CODEX_AUTH_SECRET_KEY);
      removed += 1;
    }
    for (const accountKey of (await this.readIndex()).accountKeys) {
      const raw = await this.secrets.get(this.accountKeyFor(accountKey));
      if (raw === undefined) {
        // An index entry without a credential (e.g. restored by a concurrent index write) is dropped.
        await this.deleteCredential(accountKey);
      } else if (isCodexCliCredential(raw)) {
        await this.deleteCredential(accountKey);
        removed += 1;
      }
    }
    return removed;
  }

  // ------------------------------------------------------------------
  // Internals
  // ------------------------------------------------------------------

  private accountKeyFor(accountKey: string): string {
    return `${ACCOUNT_SECRET_PREFIX}${accountKey}`;
  }

  private async readIndex(): Promise<AccountsIndex> {
    const raw = await this.secrets.get(ACCOUNTS_INDEX_SECRET_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as AccountsIndex;
        if (Array.isArray(parsed?.accountKeys)) {
          return { accountKeys: parsed.accountKeys.filter((k): k is string => typeof k === 'string'), activeAccountKey: typeof parsed.activeAccountKey === 'string' ? parsed.activeAccountKey : undefined };
        }
      } catch { /* fall through to reconstruct from active key */ }
    }
    const active = await this.secrets.get(ACTIVE_ACCOUNT_SECRET_KEY);
    return { accountKeys: [], activeAccountKey: active ?? undefined };
  }

  private async writeIndex(index: AccountsIndex): Promise<void> {
    await this.secrets.store(ACCOUNTS_INDEX_SECRET_KEY, JSON.stringify(index));
    if (index.activeAccountKey) {
      await this.secrets.store(ACTIVE_ACCOUNT_SECRET_KEY, index.activeAccountKey);
    } else {
      await this.secrets.delete(ACTIVE_ACCOUNT_SECRET_KEY);
    }
  }

  private async addToIndex(accountKey: string): Promise<void> {
    const index = await this.readIndex();
    if (!index.accountKeys.includes(accountKey)) {
      index.accountKeys.push(accountKey);
    }
    if (!index.activeAccountKey) {
      index.activeAccountKey = accountKey;
    }
    await this.writeIndex(index);
  }

  private async findAccountKeyFor(record: CodexCredentialRecord): Promise<string | undefined> {
    const incomingIdentity = identityForCredential(record);
    for (const accountKey of (await this.readIndex()).accountKeys) {
      const raw = await this.secrets.get(this.accountKeyFor(accountKey));
      const stored = raw ? parseCredential(raw) : undefined;
      if (stored && isSameCodexAccountOwner(incomingIdentity, identityForCredential(stored))) {
        return accountKey;
      }
    }
    return undefined;
  }

  /** Move the legacy single-key record into a derived account key. Runs once. */
  private async migrateLegacyIfNeeded(): Promise<void> {
    const legacyRaw = await this.secrets.get(CODEX_AUTH_SECRET_KEY);
    if (!legacyRaw) return;
    const record = parseCredential(legacyRaw);
    if (!record) return;

    const key = deriveAccountKey(record);
    try {
      await this.secrets.store(this.accountKeyFor(key), JSON.stringify(record));
      await this.addToIndex(key);
      await this.secrets.delete(CODEX_AUTH_SECRET_KEY);
    } catch { /* retain the legacy secret so a later access can retry migration */ }
  }
}

export function randomRevision(): string { return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`; }

function parseCredential(raw: string): CodexCredentialRecord | undefined {
  try {
    const value = JSON.parse(raw) as unknown;
    if (isCredential(value)) return value;
  } catch { /* invalid stored secret is treated as absent */ }
  return undefined;
}

/** Records this extension used to keep for Codex CLI credentials (no longer supported). */
function isCodexCliCredential(raw: string): boolean {
  try {
    const value = JSON.parse(raw) as { schemaVersion?: unknown; source?: unknown; auth_mode?: unknown } | null;
    if (!value || typeof value !== 'object') return false;
    if (value.schemaVersion === 2) return value.source === 'importedAuthJson' || value.source === 'legacyCodexFile';
    return value.auth_mode === 'chatgpt';
  } catch {
    return false;
  }
}

/** Stable per-account secret suffix derived from the credential's identity. */
function deriveAccountKey(record: CodexCredentialRecord): string {
  const accountId = record.tokens.account_id;
  if (accountId?.trim()) return sanitize(accountId.trim());
  if (record.email?.trim()) return sanitize(record.email.trim());
  try {
    const payload = decodeJwtPayload(record.tokens.id_token);
    if (payload && typeof payload === 'object') {
      const email = (payload as Record<string, unknown>).email;
      if (typeof email === 'string' && email.trim()) return sanitize(email.trim());
    }
  } catch { /* fall through */ }
  return sanitize(`account-${record.revision}`);
}

function sanitize(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function isCredential(value: unknown): value is CodexCredentialRecord {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<CodexCredentialRecord>;
  return candidate.schemaVersion === 2 && candidate.source === 'extensionOAuth';
}
