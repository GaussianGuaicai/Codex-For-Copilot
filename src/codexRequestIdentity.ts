export const CODEX_IDENTITY_UPSTREAM_COMMIT = '657a993cbee87acf52d14b758ce49dbd46d1b8eb';

export type CodexRequestIdentityProfile = 'extension' | 'neutral' | 'custom';

export interface CustomRequestIdentity {
  originator?: string;
  userAgent?: string;
  version?: string;
  agentName?: string;
  source?: string;
}

export interface ResolvedRequestIdentity {
  profile: CodexRequestIdentityProfile;
  originator?: string;
  userAgent?: string;
  version?: string;
  agentName?: string;
  source?: string;
}

export interface RequestIdentitySettings {
  profile: CodexRequestIdentityProfile;
  custom: CustomRequestIdentity;
}

export interface ResolveRequestIdentityOptions {
  profile?: CodexRequestIdentityProfile;
  custom?: CustomRequestIdentity;
  extensionVersion: string;
  extensionUserAgent: string;
}

/** Resolve client declaration once; protocol and transports only project this value. */
export function resolveRequestIdentity(options: ResolveRequestIdentityOptions): ResolvedRequestIdentity {
  const profile = options.profile ?? 'extension';
  if (profile === 'neutral') {
    return { profile };
  }
  if (profile === 'custom') {
    return { profile, ...normalizeCustomRequestIdentity(options.custom) };
  }
  return {
    profile: 'extension',
    originator: 'codex-for-copilot',
    userAgent: options.extensionUserAgent,
    version: options.extensionVersion,
    agentName: 'codex-for-copilot',
    source: 'vscode-language-model-provider'
  };
}

export function normalizeCustomRequestIdentity(value: unknown): CustomRequestIdentity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const input = value as Record<string, unknown>;
  return Object.fromEntries(['originator', 'userAgent', 'version', 'agentName', 'source'].flatMap((key) => {
    const normalized = normalizeIdentityValue(input[key], key === 'userAgent' ? 512 : 128);
    if (normalized === undefined || isReservedIdentityValue(key, normalized)) {
      return [];
    }
    return [[key, normalized]];
  })) as CustomRequestIdentity;
}

function normalizeIdentityValue(value: unknown, maxBytes: number): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed && Buffer.byteLength(trimmed) <= maxBytes && /^[\x20-\x7e]+$/.test(trimmed)
    ? trimmed
    : undefined;
}

const OWN_CLIENT_NAME = 'codex-for-copilot';

/**
 * Whether a client name or User-Agent declares an OpenAI first-party client (Codex CLI,
 * Codex IDE, ChatGPT, ...). This extension must never declare itself as one of them.
 * The leading word and every `product/version` token are checked; `(...)` comments are not.
 */
export function isReservedClientName(value: string): boolean {
  const tokens = value.replace(/\([^)]*\)?/g, ' ').trim().split(/\s+/);
  return tokens.some((token, index) => (index === 0 || token.includes('/'))
    && isReservedProduct(token.split('/', 1)[0]));
}

function isReservedProduct(product: string): boolean {
  const normalized = product.toLowerCase();
  return normalized !== OWN_CLIENT_NAME && /^(?:codex|openai|chatgpt)/.test(normalized);
}

/** Codex agent paths such as `/root` identify turns of the Codex CLI's own agent tree. */
export function isReservedAgentName(value: string): boolean {
  return value.trim().startsWith('/') || isReservedClientName(value);
}

function isReservedIdentityValue(key: string, value: string): boolean {
  if (key === 'agentName') {
    return isReservedAgentName(value);
  }
  return (key === 'originator' || key === 'userAgent') && isReservedClientName(value);
}
