const {
  ANTHROPIC_USAGE_URL,
  ANTHROPIC_RATE_LIMIT_BACKOFF_MS,
  ANTHROPIC_MIN_POLL_INTERVAL_MS,
} = require("../constants");
const { runAuthenticatedUsage } = require("./authenticatedUsageRunner");
const { formatReset, safePct, safeRawPct } = require("./time");
const {
  acquireSharedLease,
  getAnthropicSharedPaths,
  isSharedCacheFresh,
  readSharedCache,
  releaseSharedLease,
  waitForSharedCache,
  writeSharedCache,
} = require("./sharedCache");
const { fetchWithTimeout, getErrorMessage } = require("./engineUtils");
const { ensureAnthropicAuth, getAnthropicAuthFailureDiagnostic } = require("./anthropicAuth");

function normalizeAnthropicUsage(data) {
  const windows = [];
  const fiveHour = data?.five_hour ?? data?.fiveHour;
  const sevenDay = data?.seven_day ?? data?.sevenDay;
  const sessionLimitPercent = getAnthropicLimitPercent(data, { group: "session", kind: "session" });
  const weeklyLimitPercent = getAnthropicLimitPercent(data, { group: "weekly", kind: "weekly_all" });
  if (fiveHour) {
    windows.push({
      id: "anthropic-5h",
      label: "5h",
      percentUsed: sessionLimitPercent ?? safePct(fiveHour.utilization),
      resetText: formatReset(fiveHour.resets_at ?? fiveHour.reset),
    });
  }
  if (sevenDay) {
    windows.push({
      id: "anthropic-7d",
      label: "7d",
      percentUsed: weeklyLimitPercent ?? safePct(sevenDay.utilization),
      resetText: formatReset(sevenDay.resets_at ?? sevenDay.reset),
    });
  }

  let billing = null;
  const extra = data?.extra_usage;
  if (extra?.is_enabled) {
    const used = normalizeAnthropicCredits(extra.used_credits);
    const limit = normalizeAnthropicCredits(extra.monthly_limit);
    billing = {
      label: "Extra usage",
      amountUsed: used,
      amountLimit: limit,
      percentUsed: limit > 0 ? safeRawPct((used / limit) * 100) : 0,
      available: true,
    };
  }

  return {
    provider: "anthropic",
    label: "Claude",
    windows,
    billing,
    limitReached: false,
  };
}

function getAnthropicLimitPercent(data, { group, kind }) {
  const limits = Array.isArray(data?.limits) ? data.limits : [];
  const limit = limits.find((entry) => entry?.group === group) ?? limits.find((entry) => entry?.kind === kind);
  if (limit?.percent === undefined) return null;
  return safeRawPct(limit.percent);
}

function normalizeAnthropicCredits(value) {
  const amount = Number(value) || 0;
  return amount / 100;
}

async function fetchAnthropicUsage(token) {
  const response = await fetchWithTimeout(ANTHROPIC_USAGE_URL, {
    headers: {
      Authorization: `Bearer ${token}`,
      "anthropic-beta": "oauth-2025-04-20",
    },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Anthropic ${response.status}: ${body.slice(0, 200)}`);
  }
  return response.json();
}

function createAnthropicSharedCache(state, diagnostics, refreshedAt = Date.now()) {
  const anthropicDiagnostics = diagnostics.filter((diagnostic) => diagnostic.startsWith("Claude "));
  return {
    provider: state.anthropicProvider ?? null,
    backoffUntil: state.anthropicBackoffUntil ?? 0,
    diagnostics: anthropicDiagnostics,
    refreshedAt,
  };
}

function applyAnthropicSharedCache(cache, providers, diagnostics, nextState, anthropicPolicy, now = Date.now()) {
  if (!cache) return false;

  if (cache.provider) {
    nextState.anthropicProvider = cache.provider;
  }
  if (Number.isFinite(cache.backoffUntil)) {
    nextState.anthropicBackoffUntil = Math.max(nextState.anthropicBackoffUntil ?? 0, cache.backoffUntil);
  }

  const anthropicDiagnostics = Array.isArray(cache.diagnostics) ? cache.diagnostics : [];
  for (const diagnostic of anthropicDiagnostics) {
    if (!diagnostics.includes(diagnostic)) diagnostics.push(diagnostic);
  }

  if ((now < (nextState.anthropicBackoffUntil ?? 0) || anthropicDiagnostics.length || cache.provider) && cache.provider && anthropicPolicy?.preserveLastKnownLiveProvider) {
    providers.push(cache.provider);
  }

  return Boolean(cache.provider || anthropicDiagnostics.length || now < (nextState.anthropicBackoffUntil ?? 0));
}

async function loadAnthropicUsage(paths, nextState, now, anthropicPolicy, dependencies = {}) {
  const providers = [];
  const diagnostics = [];
  const holderId = `pid-${process.pid}`;
  const refreshIntervalSeconds = Math.max(
    Number(paths.liveRefreshIntervalSeconds) || (ANTHROPIC_MIN_POLL_INTERVAL_MS / 1000),
    ANTHROPIC_MIN_POLL_INTERVAL_MS / 1000,
  );
  const sharedDependencies = dependencies.sharedState || {};
  const shared = getAnthropicSharedPaths(paths.openCodeAuthPath);
  const cachedSnapshot = await readSharedCache(shared, sharedDependencies);

  if (cachedSnapshot?.provider) {
    nextState.anthropicProvider = cachedSnapshot.provider;
  }
  if (Number.isFinite(cachedSnapshot?.backoffUntil)) {
    nextState.anthropicBackoffUntil = Math.max(nextState.anthropicBackoffUntil ?? 0, cachedSnapshot.backoffUntil);
  }

  if (now < nextState.anthropicBackoffUntil) {
    diagnostics.push("Claude rate limited; using backoff window");
    if (anthropicPolicy?.preserveLastKnownLiveProvider && nextState.anthropicProvider) {
      providers.push(nextState.anthropicProvider);
    }
    await writeSharedCache(shared, createAnthropicSharedCache(nextState, diagnostics, now), sharedDependencies);
    return { providers, diagnostics };
  }

  if (isSharedCacheFresh(cachedSnapshot, refreshIntervalSeconds, now) && applyAnthropicSharedCache(cachedSnapshot, providers, diagnostics, nextState, anthropicPolicy, now)) {
    return { providers, diagnostics };
  }

  const hasLease = await acquireSharedLease(shared, holderId, now, sharedDependencies);
  if (!hasLease) {
    const sharedSnapshot = await waitForSharedCache(shared, now, sharedDependencies);
    if (applyAnthropicSharedCache(sharedSnapshot, providers, diagnostics, nextState, anthropicPolicy, now)) {
      return { providers, diagnostics };
    }
    return { providers, diagnostics };
  }

  try {
    const latestCache = await readSharedCache(shared, sharedDependencies);
    if (isSharedCacheFresh(latestCache, refreshIntervalSeconds, now) && applyAnthropicSharedCache(latestCache, providers, diagnostics, nextState, anthropicPolicy, now)) {
      return { providers, diagnostics };
    }

    const anthropicResult = await runAuthenticatedUsage({
      ensureAuth: ({ forceRefresh }) => ensureAnthropicAuth(paths.openCodeAuthPath, {
        forceRefresh,
        claudeCodeCredentialsPath: paths.claudeCodeCredentialsPath,
      }),
      getToken: (authResult) => authResult?.auth?.anthropic?.access ?? null,
      getRetryToken: (authResult, previousToken) => {
        const retryToken = authResult?.refreshed ? authResult?.auth?.anthropic?.access : null;
        return retryToken && retryToken !== previousToken ? retryToken : null;
      },
      fetchUsage: fetchAnthropicUsage,
      normalizeUsage: normalizeAnthropicUsage,
      isAuthError: (message) => message.includes("Anthropic 401"),
      getAuthDiagnostic: (status) => status === "expired" ? "Claude auth expired" : null,
      getAuthFailureDiagnostic: getAnthropicAuthFailureDiagnostic,
      getFetchFailureDiagnostic: (error) => {
        const message = getErrorMessage(error);
        if (message.includes("Anthropic 429")) {
          return `Claude rate limited; backing off for ${Math.round(ANTHROPIC_RATE_LIMIT_BACKOFF_MS / 60000)}m`;
        }
        return `Claude fetch failed: ${message}`;
      },
    });

    if (anthropicResult.provider) {
      providers.push(anthropicResult.provider);
      nextState.anthropicProvider = anthropicResult.provider;
      nextState.anthropicBackoffUntil = 0;
    } else if (anthropicResult.diagnostic) {
      diagnostics.push(anthropicResult.diagnostic);
      if (anthropicResult.diagnostic.includes("Claude rate limited; backing off")) {
        nextState.anthropicBackoffUntil = now + ANTHROPIC_RATE_LIMIT_BACKOFF_MS;
        if (anthropicPolicy?.preserveLastKnownLiveProvider && nextState.anthropicProvider) {
          providers.push(nextState.anthropicProvider);
        }
      }
    }

    await writeSharedCache(shared, createAnthropicSharedCache(nextState, diagnostics), sharedDependencies);
    return { providers, diagnostics };
  } finally {
    await releaseSharedLease(shared, holderId, sharedDependencies);
  }
}

module.exports = {
  normalizeAnthropicUsage,
  getAnthropicLimitPercent,
  normalizeAnthropicCredits,
  fetchAnthropicUsage,
  createAnthropicSharedCache,
  applyAnthropicSharedCache,
  loadAnthropicUsage,
};
