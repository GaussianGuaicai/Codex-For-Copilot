export function isGpt6OrNewerModel(model) {
  const major = typeof model === 'string' ? /^gpt-(\d+)(?:[.-]|$)/.exec(model)?.[1] : undefined;
  return major !== undefined && Number(major) >= 6;
}

export function resolveLiveBackendModel(value = process.env.CODEX_TEST_MODEL) {
  const model = value?.trim() || 'gpt-6.3-astra';
  if (!isGpt6OrNewerModel(model)) {
    throw new Error('CODEX_TEST_MODEL must name a GPT-6 or newer model for live backend tests.');
  }
  return model;
}