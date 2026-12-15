import * as vscode from 'vscode';
import type { ProviderConfig } from './config';
import { assertChatGptCredentialEndpoint, type ApiCredentials } from './secrets';
import { normalizeBaseURL } from './responsesClient';
import { codexFetch } from './auth/codexAuthRequest';
import { applyClientIdentityHeaders } from './codexProtocol';
import type { ResolvedRequestIdentity } from './codexRequestIdentity';
import { proxyAwareFetch } from './proxyFetch';
import {
  getReasoningEffortDescription,
  getReasoningEffortLabel,
  normalizeReasoningEffort,
  type ReasoningEffort
} from './reasoningEffort';

export type { ReasoningEffort } from './reasoningEffort';

const REASONING_ID_DELIMITER = '::reasoning=';
const CONTEXT_ID_DELIMITER = '::context=';
const PROVIDER_MODEL_ID_PREFIX = 'codex::';
const DEFAULT_FALLBACK_CONTEXT_WINDOW = 272000;
const DEFAULT_EFFECTIVE_CONTEXT_WINDOW_PERCENT = 95;
const FIXED_MODEL_CONTEXT_WINDOWS: Record<string, number> = {
  'gpt-5.5': 272000,
  'gpt-5.4': 272000,
  'gpt-5.4-mini': 272000,
  'gpt-5.3-codex-spark': 128000,
  'codex-auto-review': 272000
};

const MODEL_DESCRIPTION_FALLBACKS: Record<string, string> = {
  'gpt-5.5': 'Frontier model for complex coding, research, and real-world work.',
  'gpt-5.4': 'Strong model for everyday coding.',
  'gpt-5.4-mini': 'Small, fast, and cost-efficient model for simpler coding tasks.',
  'gpt-5.3-codex-spark': 'Ultra-fast text-only coding model.',
  'codex-auto-review': 'Automatic approval review model for Codex.'
};

const MODEL_DEFAULT_REASONING_FALLBACKS: Partial<Record<string, ReasoningEffort>> = {
  'gpt-5.5': 'xhigh',
  'gpt-5.4': 'medium',
  'gpt-5.4-mini': 'medium',
  'gpt-5.3-codex-spark': 'high',
  'codex-auto-review': 'medium'
};

interface UpstreamReasoningLevel {
  effort?: unknown;
  description?: unknown;
}

interface ReasoningOption {
  effort: ReasoningEffort;
  description: string;
}

interface UpstreamModel {
  slug?: unknown;
  display_name?: unknown;
  description?: unknown;
  context_window?: unknown;
  max_context_window?: unknown;
  effective_context_window_percent?: unknown;
  input_modalities?: unknown;
  comp_hash?: unknown;
  supported_in_api?: unknown;
  visibility?: unknown;
  multi_agent_version?: unknown;
  minimal_client_version?: unknown;
  default_reasoning_level?: unknown;
  supported_reasoning_levels?: unknown;
  supports_reasoning_effort_updates?: unknown;
}

export interface ResolvedProviderModel {
  info: vscode.LanguageModelChatInformation;
  requestModel: string;
  reasoningEffort?: ReasoningEffort;
  supportsReasoningEffortUpdates?: boolean;
  rawContextWindow: number;
  maximumRawContextWindow?: number;
  effectiveInputBudget: number;
}

interface ContextSizeOption {
  readonly value: number;
  readonly rawContextWindow: number;
  readonly description: string;
}

type ModelConfigurationSchema = {
  readonly properties: {
    reasoningEffort?: {
      readonly type: 'string';
      readonly title: string;
      readonly enum: readonly ReasoningEffort[];
      readonly enumItemLabels: readonly string[];
      readonly enumDescriptions: readonly string[];
      readonly default: ReasoningEffort;
      readonly group: 'navigation';
    };
    contextSize?: {
      readonly type: 'number';
      readonly title: string;
      readonly enum: readonly number[];
      readonly enumItemLabels: readonly string[];
      readonly enumDescriptions: readonly string[];
      readonly default: number;
      readonly group: 'tokens';
    };
  };
};

type ModelPickerChatInformation = vscode.LanguageModelChatInformation & {
  readonly configurationSchema?: ModelConfigurationSchema;
};

export interface ParsedModelIdentifier {
  requestModel: string;
  reasoningEffort?: ReasoningEffort;
}

export async function fetchAvailableModels(
  config: ProviderConfig,
  credentials: ApiCredentials,
  token: vscode.CancellationToken,
  clientIdentity?: ResolvedRequestIdentity
): Promise<UpstreamModel[]> {
  const modelsURL = new URL(`${normalizeBaseURL(config.baseURL)}/models`);
  modelsURL.searchParams.set('client_version', config.clientVersion);
  if (credentials.kind === 'codexAccessToken') {
    assertChatGptCredentialEndpoint(modelsURL);
  }

  const headers = { ...credentials.headers };
  if (clientIdentity) {
    applyClientIdentityHeaders(headers, clientIdentity);
  }
  const init = {
    method: 'GET',
    headers,
    signal: toAbortSignal(token)
  };
  const response = credentials.authManager
    ? await codexFetch(credentials.authManager, modelsURL, init, proxyAwareFetch, credentials.accountKey)
    : await proxyAwareFetch(modelsURL, {
        ...init,
        headers: {
          Authorization: `Bearer ${credentials.apiKey}`,
          ...credentials.headers
        }
      });

  if (!response.ok) {
    throw new Error(`Model discovery failed with ${response.status} ${response.statusText}`);
  }

  const payload = (await response.json()) as { models?: unknown; data?: unknown } | null;
  const discovered = Array.isArray(payload?.models)
    ? payload.models
    : Array.isArray(payload?.data)
      ? payload.data
      : undefined;
  if (!discovered) {
    throw new Error('Model discovery returned an invalid catalog.');
  }
  if (!discovered.every(isUpstreamModel)) {
    throw new Error('Model discovery returned an invalid catalog.');
  }

  return discovered
    .filter((model) => isModelVisible(model, credentials.kind, config.includeHiddenModels));
}

export function buildProviderModels(
  config: ProviderConfig,
  upstreamModels: UpstreamModel[],
  credentialKind: ApiCredentials['kind']
): ResolvedProviderModel[] {
  const seenModelIds = new Set<string>();
  const models = upstreamModels
    .flatMap((model) => buildDiscoveredModels(model, config, credentialKind))
    .filter((model) => {
      if (seenModelIds.has(model.info.id)) {
        return false;
      }

      seenModelIds.add(model.info.id);
      return true;
    });
  return models;
}

export function buildFallbackModel(config: ProviderConfig, credentialKind: ApiCredentials['kind']): ResolvedProviderModel {
  const rawContextWindow = getFallbackContextWindow(config.model);
  const effectiveInputBudget = getEffectiveInputBudget(
    rawContextWindow,
    config.effectiveContextWindowPercent ?? DEFAULT_EFFECTIVE_CONTEXT_WINDOW_PERCENT
  );
  const reasoningEffort = getDefaultReasoningEffort(undefined, config.model);
  const reasoningOptions = getReasoningOptions(undefined, config.model);
  return {
    requestModel: config.model,
    reasoningEffort,
    rawContextWindow,
    effectiveInputBudget,
    info: {
      id: toProviderModelId(config.model),
      name: formatDisplayName(config.model),
      family: config.model,
      version: '1.0.0',
      maxInputTokens: effectiveInputBudget,
      maxOutputTokens: config.maxOutputTokens,
      tooltip: getModelDescription(undefined, config.model),
      detail: buildModelDetail(
        rawContextWindow,
        effectiveInputBudget,
        reasoningOptions,
        reasoningEffort,
        config.baseURL,
        undefined
      ),
      capabilities: {
        imageInput: false,
        toolCalling: true
      }
    }
  };
}

export function parseModelIdentifier(modelId: string): ParsedModelIdentifier {
  const normalizedModelId = stripProviderModelIdPrefix(modelId);
  const delimiterIndex = normalizedModelId.indexOf(REASONING_ID_DELIMITER);
  const profiledModel = delimiterIndex < 0 ? normalizedModelId : normalizedModelId.slice(0, delimiterIndex);
  const contextDelimiterIndex = profiledModel.indexOf(CONTEXT_ID_DELIMITER);
  const requestModel = contextDelimiterIndex < 0 ? profiledModel : profiledModel.slice(0, contextDelimiterIndex);
  const reasoningEffort = delimiterIndex < 0
    ? undefined
    : normalizeReasoningEffort(normalizedModelId.slice(delimiterIndex + REASONING_ID_DELIMITER.length));
  return { requestModel, reasoningEffort };
}

export function isProviderModelIdentifier(modelId: string | undefined): modelId is string {
  return typeof modelId === 'string' && modelId.startsWith(PROVIDER_MODEL_ID_PREFIX);
}

function buildDiscoveredModels(
  model: UpstreamModel,
  config: ProviderConfig,
  credentialKind: ApiCredentials['kind']
): ResolvedProviderModel[] {
  const slug = typeof model.slug === 'string' && model.slug.trim() ? model.slug.trim() : config.model;
  const displayName = getDiscoveredDisplayName(model, config.model);
  const reasoningOptions = getReasoningOptions(model, slug);
  const reasoningEfforts = reasoningOptions.map((option) => option.effort);
  const defaultReasoningEffort = getDefaultReasoningEffort(model, slug);
  const activeRawContextWindow = getModelContextWindow(slug, model.context_window);
  const effectiveContextWindowPercent = config.effectiveContextWindowPercent
    ?? getEffectiveContextWindowPercent(model.effective_context_window_percent);
  const activeInputBudget = getEffectiveInputBudget(activeRawContextWindow, effectiveContextWindowPercent);
  const maximumContextWindow = getPositiveInteger(model.max_context_window);
  const longRawContextWindow = getLongContextWindow(activeRawContextWindow, maximumContextWindow);
  const contextSizeOptions = getContextSizeOptions(
    activeRawContextWindow,
    activeInputBudget,
    longRawContextWindow,
    effectiveContextWindowPercent
  );
  const selectedContextSizeOptions = config.contextWindowMode === 'standard'
    ? contextSizeOptions.slice(0, 1)
    : config.contextWindowMode === 'long'
      ? contextSizeOptions.slice(-1)
      : contextSizeOptions;
  const effectiveInputBudget = selectedContextSizeOptions[0].value;
  const displayedRawContextWindow = selectedContextSizeOptions[0].rawContextWindow;
  const maximumEffectiveInputBudget = Math.max(...selectedContextSizeOptions.map((option) => option.value));
  const imageInput = Array.isArray(model.input_modalities) && model.input_modalities.includes('image');
  const tooltip = getModelDescription(model, slug);
  const versionBase = typeof model.comp_hash === 'string' && model.comp_hash.trim() ? model.comp_hash.trim() : '1.0.0';
  const configurationSchema = buildModelConfigurationSchema(
    reasoningOptions,
    defaultReasoningEffort ?? reasoningEfforts[0],
    selectedContextSizeOptions
  );

  const info: ModelPickerChatInformation = {
    id: toProviderModelId(slug),
    name: displayName,
    family: slug,
    version: versionBase,
    maxInputTokens: maximumEffectiveInputBudget,
    maxOutputTokens: config.maxOutputTokens,
    tooltip,
    detail: buildModelDetail(
      displayedRawContextWindow,
      effectiveInputBudget,
      reasoningOptions,
      defaultReasoningEffort,
      undefined,
      maximumContextWindow
    ),
    capabilities: {
      imageInput,
      toolCalling: true
    },
    ...(configurationSchema ? { configurationSchema } : {})
  };

  return [{
    requestModel: slug,
    supportsReasoningEffortUpdates: model.supports_reasoning_effort_updates === true,
    reasoningEffort: defaultReasoningEffort ?? reasoningEfforts[0],
    rawContextWindow: activeRawContextWindow,
    maximumRawContextWindow: maximumContextWindow,
    effectiveInputBudget,
    info
  }];
}

function getReasoningOptions(model: UpstreamModel | undefined, slug: string): ReasoningOption[] {
  const upstreamOptions = Array.isArray(model?.supported_reasoning_levels)
    ? model.supported_reasoning_levels
        .map((level) => toReasoningOption(level as UpstreamReasoningLevel))
        .filter((level): level is ReasoningOption => level !== undefined)
    : [];

  const ordered: ReasoningOption[] = [];
  const defaultEffort = getDefaultReasoningEffort(model, slug);
  if (defaultEffort) {
    ordered.push({
      effort: defaultEffort,
      description: getReasoningEffortDescription(defaultEffort)
    });
  }

  for (const option of upstreamOptions) {
    const existingIndex = ordered.findIndex((entry) => entry.effort === option.effort);
    if (existingIndex >= 0) {
      ordered[existingIndex] = option;
    } else {
      ordered.push(option);
    }
  }

  return ordered;
}

function toReasoningOption(level: UpstreamReasoningLevel): ReasoningOption | undefined {
  const effort = normalizeReasoningEffort(level.effort);
  if (!effort) {
    return undefined;
  }

  return {
    effort,
    description: typeof level.description === 'string' && level.description.trim()
      ? normalizeSentence(level.description.trim())
      : getReasoningEffortDescription(effort)
  };
}

function getDefaultReasoningEffort(model: UpstreamModel | undefined, slug: string): ReasoningEffort | undefined {
  return normalizeReasoningEffort(model?.default_reasoning_level) ?? MODEL_DEFAULT_REASONING_FALLBACKS[slug];
}

function getModelDescription(model: UpstreamModel | undefined, slug: string): string {
  if (typeof model?.description === 'string' && model.description.trim()) {
    return model.description.trim();
  }

  return MODEL_DESCRIPTION_FALLBACKS[slug] ?? 'Codex model discovered from the ChatGPT Codex backend.';
}

function getDiscoveredDisplayName(model: UpstreamModel, fallbackModel: string): string {
  if (typeof model.display_name === 'string' && model.display_name.trim()) {
    return model.display_name.trim();
  }

  const slug = typeof model.slug === 'string' && model.slug.trim() ? model.slug.trim() : fallbackModel;
  return formatDisplayName(slug);
}

function formatDisplayName(model: string): string {
  const normalized = model.trim() || 'gpt-5.5';
  return normalized
    .replace(/^gpt/i, 'GPT')
    .replace(/codex/gi, 'Codex');
}

function getModelContextWindow(model: string, discoveredContextWindow: unknown): number {
  return getPositiveInteger(discoveredContextWindow) ?? getFallbackContextWindow(model);
}

function getFallbackContextWindow(model: string): number {
  return FIXED_MODEL_CONTEXT_WINDOWS[model] ?? DEFAULT_FALLBACK_CONTEXT_WINDOW;
}

function getEffectiveContextWindowPercent(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 100
    ? value
    : DEFAULT_EFFECTIVE_CONTEXT_WINDOW_PERCENT;
}

function getEffectiveInputBudget(rawContextWindow: number, percent: number): number {
  return Math.floor(rawContextWindow * percent / 100);
}

function getLongContextWindow(activeContextWindow: number, maximumContextWindow: number | undefined): number | undefined {
  return maximumContextWindow !== undefined && maximumContextWindow > activeContextWindow
    ? maximumContextWindow
    : undefined;
}

function toProviderModelId(requestModel: string): string {
  return `${PROVIDER_MODEL_ID_PREFIX}${requestModel}`;
}

function stripProviderModelIdPrefix(modelId: string): string {
  return modelId.startsWith(PROVIDER_MODEL_ID_PREFIX)
    ? modelId.slice(PROVIDER_MODEL_ID_PREFIX.length)
    : modelId;
}

function buildModelDetail(
  activeRawContextWindow: number,
  effectiveInputBudget: number,
  reasoningOptions?: readonly ReasoningOption[],
  defaultReasoningEffort?: ReasoningEffort,
  sourceHint?: string,
  maximumContextWindow?: number
): string {
  const hasLargerMaximum = maximumContextWindow !== undefined && maximumContextWindow > activeRawContextWindow;
  const parts = [
    `Effective input budget: ${formatTokenCount(effectiveInputBudget)}`,
    `Raw context window: ${formatTokenCount(activeRawContextWindow)}${hasLargerMaximum ? ' (active)' : ''}`
  ];

  if (hasLargerMaximum) {
    parts.push(`Maximum context: ${formatTokenCount(maximumContextWindow)} (opt-in)`);
  }

  appendReasoningDetail(parts, reasoningOptions, defaultReasoningEffort);

  if (sourceHint) {
    parts.push(sourceHint);
  }

  return parts.join(' | ');
}

function appendReasoningDetail(
  parts: string[],
  reasoningOptions?: readonly ReasoningOption[],
  defaultReasoningEffort?: ReasoningEffort
): void {
  if (!reasoningOptions || reasoningOptions.length === 0) {
    return;
  }

  const labels = reasoningOptions.map((option) => formatReasoningEffort(option.effort));
  if (defaultReasoningEffort) {
    parts.push(`Thinking: ${labels.join(', ')} (default: ${formatReasoningEffort(defaultReasoningEffort)})`);
  } else {
    parts.push(`Thinking: ${labels.join(', ')}`);
  }
}

function getContextSizeOptions(
  activeRawContextWindow: number,
  effectiveInputBudget: number,
  longRawContextWindow: number | undefined,
  effectiveContextWindowPercent: number
): ContextSizeOption[] {
  const options: ContextSizeOption[] = [{
    value: effectiveInputBudget,
    rawContextWindow: activeRawContextWindow,
    description: 'Default context size.'
  }];

  if (!longRawContextWindow) {
    return options;
  }

  const longEffectiveInputBudget = getEffectiveInputBudget(longRawContextWindow, effectiveContextWindowPercent);
  if (longEffectiveInputBudget <= effectiveInputBudget) {
    return options;
  }

  options.push({
    value: longEffectiveInputBudget,
    rawContextWindow: longRawContextWindow,
    description: 'Long context.'
  });
  return options;
}

function buildModelConfigurationSchema(
  reasoningOptions: readonly ReasoningOption[],
  defaultEffort: ReasoningEffort | undefined,
  contextSizeOptions: readonly ContextSizeOption[]
): ModelConfigurationSchema | undefined {
  const properties: ModelConfigurationSchema['properties'] = {};

  if (reasoningOptions.length > 1 && defaultEffort) {
    properties.reasoningEffort = {
      type: 'string',
      title: 'Thinking Effort',
      enum: reasoningOptions.map((option) => option.effort),
      enumItemLabels: reasoningOptions.map((option) => formatReasoningEffort(option.effort)),
      enumDescriptions: reasoningOptions.map((option) => option.description),
      default: defaultEffort,
      group: 'navigation'
    };
  }

  if (contextSizeOptions.length > 1) {
    properties.contextSize = {
      type: 'number',
      title: 'Context Size',
      enum: contextSizeOptions.map((option) => option.value),
      enumItemLabels: contextSizeOptions.map((option) => formatContextSize(option.value)),
      enumDescriptions: contextSizeOptions.map((option) =>
        `${option.description} Raw context window: ${formatContextSize(option.rawContextWindow)}.`
      ),
      default: contextSizeOptions[0].value,
      group: 'tokens'
    };
  }

  return Object.keys(properties).length > 0 ? { properties } : undefined;
}

function formatContextSize(value: number): string {
  if (value < 1000) {
    return formatTokenCount(value);
  }

  return `${Number((value / 1000).toFixed(1))}K`;
}

function formatTokenCount(value: number): string {
  return `${value.toLocaleString()} tokens`;
}

function formatReasoningEffort(effort: ReasoningEffort): string {
  return getReasoningEffortLabel(effort);
}

function normalizeSentence(value: string): string {
  return /[.!?]$/.test(value) ? value : `${value}.`;
}

function isUpstreamModel(value: unknown): value is UpstreamModel {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }

  const slug = (value as UpstreamModel).slug;
  return typeof slug === 'string' && slug.trim().length > 0;
}

function isModelVisible(
  model: UpstreamModel,
  credentialKind: ApiCredentials['kind'],
  includeHiddenModels: boolean
): boolean {
  if (credentialKind === 'openaiApiKey' && model.supported_in_api === false) {
    return false;
  }

  const slug = typeof model.slug === 'string' ? model.slug.trim().toLowerCase() : '';
  if (slug === 'codex-auto-review') {
    return true;
  }

  if (typeof model.visibility === 'string') {
    const visibility = model.visibility.trim().toLowerCase();
    if (visibility === 'hidden' || visibility === 'hide') {
      return includeHiddenModels;
    }
  }

  return true;
}

function getPositiveInteger(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    return undefined;
  }

  return value;
}

function toAbortSignal(token: vscode.CancellationToken): AbortSignal | undefined {
  if (token.isCancellationRequested) {
    const controller = new AbortController();
    controller.abort();
    return controller.signal;
  }

  const controller = new AbortController();
  token.onCancellationRequested(() => controller.abort());
  return controller.signal;
}
