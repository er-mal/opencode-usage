const { getProviderPolicy } = require("./providerPolicies");
const {
  createAnthropicSharedCache,
  loadAnthropicUsage,
  normalizeAnthropicUsage,
} = require("./anthropicUsage");
const {
  createOpenAISharedCache,
  loadOpenAIUsage,
  normalizeCodexUsage,
} = require("./openaiUsage");
const {
  loadGeminiCliUsage,
  loadGeminiUsage,
  normalizeGeminiCliUsage,
  normalizeGeminiOAuthUsage,
  normalizeGeminiUsage,
  parseGeminiCliQuota,
} = require("./geminiUsage");

async function loadLiveUsage(paths, previousState = {}, env = process.env, dependencies = {}) {
  const providers = [];
  const diagnostics = [];
  const now = Date.now();
  const anthropicPolicy = getProviderPolicy("anthropic");
  const nextState = {
    anthropicBackoffUntil: previousState.anthropicBackoffUntil ?? 0,
    anthropicProvider: previousState.anthropicProvider ?? null,
    geminiLastFetchAt: previousState.geminiLastFetchAt ?? 0,
    geminiProvider: previousState.geminiProvider ?? null,
  };

  const anthropic = await loadAnthropicUsage(paths, nextState, now, anthropicPolicy, dependencies);
  providers.push(...anthropic.providers);
  diagnostics.push(...anthropic.diagnostics);

  const openAI = await loadOpenAIUsage(paths, now, dependencies);
  providers.push(...openAI.providers);
  diagnostics.push(...openAI.diagnostics);

  const gemini = await loadGeminiUsage(paths, nextState, now, env, dependencies);
  providers.push(...gemini.providers);
  diagnostics.push(...gemini.diagnostics);

  return {
    providers,
    diagnostics,
    state: nextState,
    refreshedAt: Date.now(),
  };
}

module.exports = {
  createAnthropicSharedCache,
  createOpenAISharedCache,
  loadGeminiCliUsage,
  loadAnthropicUsage,
  loadOpenAIUsage,
  normalizeGeminiUsage,
  normalizeGeminiCliUsage,
  normalizeGeminiOAuthUsage,
  normalizeAnthropicUsage,
  normalizeCodexUsage,
  parseGeminiCliQuota,
  loadLiveUsage,
};
