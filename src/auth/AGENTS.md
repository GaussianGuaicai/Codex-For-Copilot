# Auth Guidelines

## Purpose

`auth/` owns OAuth sign-in, refresh coordination, encrypted SecretStorage records, and VS Code authentication sessions.

## Key Files

- `codexAccountIdentity.ts`: best-effort JWT owner identity extraction and conservative owner matching.
- `codexSecretStore.ts`: local credential slots, account index, and legacy-storage migration.
- `codexAuthManager.ts`: sign-in, refresh, account selection, and removal of stored Codex CLI credentials.

## Constraints

- Local `accountKey` values are opaque implementation details, never remote workspace IDs for newly stored refreshable credentials.
- Reuse a stored key only for a matching user and workspace; without user IDs, a normalized email and matching workspace is the compatibility fallback. Ambiguous identities must be retained separately.
- Refresh and 401 recovery must continue to use the explicitly pinned local key so concurrent accounts cannot share locks or rotated refresh tokens.
- Authentication diagnostics may log account lifecycle and refresh outcomes, but local account keys must be hashed and logs must never contain tokens, JWT claims, or email addresses.
- VS Code authentication-session enumeration must read stored snapshots without triggering refresh; only an active account request may refresh a token.
- AuthenticationSession `accessToken` values must stay opaque placeholders; detect changed sessions by credential revision, not by token.
- Only the extension's own sign-in (`extensionOAuth`) is a usable credential. Records from the removed Codex CLI `auth.json` import (`importedAuthJson`, `legacyCodexFile`, or a pre-index auth.json bundle) must never be read as credentials, refreshed, or revoked; they are only deleted.