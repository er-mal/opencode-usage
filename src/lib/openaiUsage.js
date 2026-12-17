const {
  CODEX_USAGE_URL,
} = require("../constants");
const { runAuthenticatedUsage } = require("./authenticatedUsageRunner");
const { formatReset, safeRawPct } = require("./time");
const {
  acquireSharedLease,
  getOpenAISharedPaths,
  isSharedCacheFresh,
  readSharedCache,
  releaseSharedLease,
  waitForSharedCache,
  writeSharedCache,
} = require("./sharedCache");
const { fetchWithTimeout, getErrorMessage } = require("./engineUtils");
const { ensureOpenAIAuth, getCodexAuthDiagnostic, getCodexAuthFailureDiagnostic } = require("./openaiAuth");

function formatWindowLabel(seconds) {
  if (!seconds) return "unknown";
  const hours = seconds / 3600;
  if (hours <= 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

function normalizeCodexUsage(data) {
  const windows = [];
  const rateLimit = data?.rate_limit;
  if (rateLimit?.primary_window) {
    windows.push({
      id: "openai-primary",
      label: formatWindowLabel(rateLimit.primary_window.limit_window_seconds),
      percentUsed: safeRawPct(rateLimit.primary_window.used_percent),
      resetText: formatReset(rateLimit.primary_window.reset_at),
    });
  }

  if (rateLimit?.secondary_window) {
    windows.push({
      id: "openai-secondary",
      label: formatWindowLabel(rateLimit.secondary_window.limit_window_seconds),
      percentUsed: safeRawPct(rateLimit.secondary_window.used_percent),
      resetText: formatReset(rateLimit.secondary_window.reset_at),
    });
  }

  return {
    provider: "openai",
    label: "Codex",
    planType: data?.plan_type ?? null,
    windows,
    billing: null,
    limitReached: Boolean(rateLimit?.limit_reached),
  };
}

async function fetchCodexUsage(token) {
  const response = await fetchWithTimeout(CODEX_USAGE_URL, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Codex ${response.status}: ${body.slice(0, 200)}`);
  }
  return response.json();
}

function isCodexAuthError(message) {
  return message.includes("Codex 401") || message.includes("Codex 403");
}

function createOpenAISharedCache(provider, diagnostics, refreshedAt = Date.now()) {
  const openAIDiagnostics = diagnostics.filter((diagnostic) => diagnostic.startsWith("Codex "));
  return {
    provider: provider ?? null,
    diagnostics: openAIDiagnostics,
    refreshedAt,
  };
}

function applyOpenAISharedCache(cache, providers, diagnostics) {
  if (!cache) return false;

  const openAIDiagnostics = Array.isArray(cache.diagnostics) ? cache.diagnostics : [];
  for (const diagnostic of openAIDiagnostics) {
    if (!diagnostics.includes(diagnostic)) diagnostics.push(diagnostic);
  }

  if (cache.provider) {
    providers.push(cache.provider);
  }

  return Boolean(cache.provider || openAIDiagnostics.length);
}

async function loadOpenAIUsage(paths, now, dependencies = {}) {
  const providers = [];
  const diagnostics = [];
  const holderId = `pid-${process.pid}`;
  const refreshIntervalSeconds = Number(paths.liveRefreshIntervalSeconds) || 45;
  const sharedDependencies = dependencies.sharedState || {};
  const shared = getOpenAISharedPaths(paths.openCodeAuthPath);
  const cachedSnapshot = await readSharedCache(shared, sharedDependencies);

  if (isSharedCacheFresh(cachedSnapshot, refreshIntervalSeconds, now) && applyOpenAISharedCache(cachedSnapshot, providers, diagnostics)) {
    return { providers, diagnostics };
  }

  const hasLease = await acquireSharedLease(shared, holderId, now, sharedDependencies);
  if (!hasLease) {
    const sharedSnapshot = await waitForSharedCache(shared, now, sharedDependencies);
    applyOpenAISharedCache(sharedSnapshot, providers, diagnostics);
    return { providers, diagnostics };
  }

  try {
    const latestCache = await readSharedCache(shared, sharedDependencies);
    if (isSharedCacheFresh(latestCache, refreshIntervalSeconds, now) && applyOpenAISharedCache(latestCache, providers, diagnostics)) {
      return { providers, diagnostics };
    }

    const openAIResult = await runAuthenticatedUsage({
      ensureAuth: ({ forceRefresh }) => ensureOpenAIAuth(paths.openCodeAuthPath, paths.codexAuthPath, { forceRefresh }),
      getToken: (authResult) => authResult?.token ?? null,
      fetchUsage: fetchCodexUsage,
      normalizeUsage: normalizeCodexUsage,
      isAuthError: isCodexAuthError,
      getAuthDiagnostic: (status) => getCodexAuthDiagnostic(status) ?? "Codex auth expired",
      getAuthFailureDiagnostic: getCodexAuthFailureDiagnostic,
      getFetchFailureDiagnostic: (error) => `Codex fetch failed: ${getErrorMessage(error)}`,
    });

    if (openAIResult.provider) {
      providers.push(openAIResult.provider);
    } else if (openAIResult.diagnostic) {
      diagnostics.push(openAIResult.diagnostic);
    }

    await writeSharedCache(shared, createOpenAISharedCache(openAIResult.provider, diagnostics), sharedDependencies);
    return { providers, diagnostics };
  } finally {
    await releaseSharedLease(shared, holderId, sharedDependencies);
  }
}

module.exports = {
  formatWindowLabel,
  normalizeCodexUsage,
  fetchCodexUsage,
  isCodexAuthError,
  createOpenAISharedCache,
  applyOpenAISharedCache,
  loadOpenAIUsage,
};
