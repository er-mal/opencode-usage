const {
  GEMINI_MIN_POLL_INTERVAL_MS,
  GEMINI_CODE_ASSIST_ENDPOINT,
} = require("../constants");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { readJson, writeJson } = require("./json");
const { formatReset, safeRawPct } = require("./time");
const { fetchWithTimeout, getErrorMessage } = require("./engineUtils");
const {
  ensureGeminiAccessToken,
  fetchGeminiManagedProjectId,
  formatGeminiRefreshParts,
  hasGeminiPluginConfiguration,
  isGeminiOAuthAuth,
  parseGeminiRefreshParts,
  resolveGeminiProjectId,
  resolveGoogleApiKey,
} = require("./geminiAuth");

const GEMINI_CLI_COMMAND_CANDIDATES = ["gemini", "/usr/bin/gemini", "/usr/local/bin/gemini"];
const GEMINI_CLI_TIMEOUT_MS = 4000;
const execFileAsync = promisify(execFile);

function normalizeGeminiUsage() {
  return {
    provider: "google",
    label: "Gemini",
    windows: [],
    billing: null,
    limitReached: null,
    estimateOnly: true,
  };
}

function normalizeGeminiCliUsage(quotaSnapshot) {
  const pooledRemaining = Number(quotaSnapshot?.pooledRemaining);
  const pooledLimit = Number(quotaSnapshot?.pooledLimit);
  const pooledResetTime = quotaSnapshot?.pooledResetTime;
  if (!Number.isFinite(pooledRemaining) || !Number.isFinite(pooledLimit) || pooledLimit <= 0) {
    return null;
  }

  return {
    provider: "google",
    label: "Gemini",
    windows: [{
      id: "google-daily",
      label: "1d",
      percentUsed: safeRawPct(((pooledLimit - pooledRemaining) / pooledLimit) * 100),
      resetText: formatReset(pooledResetTime),
    }],
    billing: null,
    limitReached: pooledRemaining <= 0,
    estimateOnly: false,
  };
}

async function loadGeminiCliUsage(env = process.env, dependencies = {}) {
  const exec = dependencies.execFileAsync || execFileAsync;
  let sawGeminiCli = false;

  for (const command of GEMINI_CLI_COMMAND_CANDIDATES) {
    try {
      const { stdout, stderr } = await exec(command, ["-o", "json", "-y", "/stats model"], {
        env,
        timeout: GEMINI_CLI_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
      });
      sawGeminiCli = true;
      const quotaSnapshot = parseGeminiCliQuota(stdout || stderr || "");
      if (!quotaSnapshot) {
        return { provider: null, detected: true };
      }

      return { provider: normalizeGeminiCliUsage(quotaSnapshot), detected: true };
    } catch (error) {
      if (isMissingCommandError(error)) {
        continue;
      }

      if (isGeminiCliUnavailableError(error)) {
        sawGeminiCli = true;
        continue;
      }

      return { provider: null, detected: sawGeminiCli };
    }
  }

  return { provider: null, detected: sawGeminiCli };
}

function parseGeminiCliQuota(rawOutput) {
  const jsonCandidate = extractJsonObject(rawOutput);
  if (!jsonCandidate) return null;

  try {
    const parsed = JSON.parse(jsonCandidate);
    return findGeminiQuotaSnapshot(parsed);
  } catch {
    return null;
  }
}

function extractJsonObject(rawOutput) {
  if (typeof rawOutput !== "string") return null;
  const startIndex = rawOutput.indexOf("{");
  const endIndex = rawOutput.lastIndexOf("}");
  if (startIndex === -1 || endIndex === -1 || endIndex <= startIndex) {
    return null;
  }

  return rawOutput.slice(startIndex, endIndex + 1);
}

function findGeminiQuotaSnapshot(value) {
  if (!value || typeof value !== "object") return null;

  if (hasGeminiQuotaFields(value)) {
    return value;
  }

  for (const nestedValue of Object.values(value)) {
    const found = findGeminiQuotaSnapshot(nestedValue);
    if (found) return found;
  }

  return null;
}

function hasGeminiQuotaFields(value) {
  return value && typeof value === "object" && (Object.hasOwn(value, "pooledRemaining") || Object.hasOwn(value, "pooledLimit"));
}

function isMissingCommandError(error) {
  return Boolean(error && error.code === "ENOENT");
}

function isGeminiCliUnavailableError(error) {
  if (!error) return false;
  const message = getErrorMessage(error);
  return error.code === "ETIMEDOUT" || message.includes("Please login") || message.includes("not authenticated") || message.includes("not logged in");
}

function formatGeminiModelLabel(modelId) {
  if (!modelId) return "unknown";
  const match = modelId.match(/^gemini-([0-9]+(?:\.[0-9]+)*)-([a-z]+)/i);
  if (match) return `${match[1]} ${match[2].charAt(0).toUpperCase()}${match[2].slice(1).toLowerCase()}`;
  return modelId;
}

function normalizeGeminiOAuthUsage(quota) {
  const buckets = Array.isArray(quota?.buckets) ? quota.buckets : [];
  const windows = buckets
    .filter((bucket) => typeof bucket.remainingFraction === "number")
    .map((bucket) => ({
      id: `google-${bucket.modelId ?? "unknown"}`,
      label: formatGeminiModelLabel(bucket.modelId),
      percentUsed: safeRawPct((1 - bucket.remainingFraction) * 100),
      resetText: formatReset(bucket.resetTime),
      remainingAmount: bucket.remainingAmount,
      tokenType: bucket.tokenType,
    }))
    .sort((a, b) => b.percentUsed - a.percentUsed);

  return {
    provider: "google",
    label: "Gemini",
    windows,
    billing: null,
    limitReached: windows.length > 0 && windows[0].percentUsed >= 100 ? true : false,
    estimateOnly: false,
  };
}

async function fetchGeminiQuota(accessToken, projectId) {
  const response = await fetchWithTimeout(`${GEMINI_CODE_ASSIST_ENDPOINT}/v1internal:retrieveUserQuota`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
      "X-Goog-Api-Client": "gl-node/22.17.0",
      "Client-Metadata": "ideType=IDE_UNSPECIFIED,platform=PLATFORM_UNSPECIFIED,pluginType=GEMINI",
    },
    body: JSON.stringify({ project: projectId }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Gemini quota ${response.status}: ${body.slice(0, 200)}`);
  }

  return response.json();
}


async function loadGeminiUsage(paths, nextState, now, env = process.env, dependencies = {}) {
  const providers = [];
  const diagnostics = [];
  const openCodeAuth = (await readJson(paths.openCodeAuthPath)) ?? {};
  const openCodeConfig = (await readJson(paths.openCodeConfigPath)) ?? {};
  const googleAuth = openCodeAuth?.google;

  if (isGeminiOAuthAuth(googleAuth)) {
    if (now - nextState.geminiLastFetchAt < GEMINI_MIN_POLL_INTERVAL_MS && nextState.geminiProvider) {
      providers.push(nextState.geminiProvider);
    } else {
      let oauthProviderPushed = false;
      try {
        const { accessToken, updatedAuth: refreshedAuth } = await ensureGeminiAccessToken(
          paths.openCodeAuthPath,
          openCodeAuth,
          googleAuth,
          env,
        );
        const currentAuth = refreshedAuth ?? openCodeAuth;
        const currentGoogle = currentAuth?.google ?? googleAuth;

        let projectId = resolveGeminiProjectId(currentGoogle);

        if (!projectId) {
          const { projectId: resolvedId, reason } = await fetchGeminiManagedProjectId(accessToken);
          if (resolvedId) {
            projectId = resolvedId;
            const parts = parseGeminiRefreshParts(currentGoogle.refresh);
            const newRefresh = formatGeminiRefreshParts(parts.refreshToken, resolvedId, undefined);
            const updatedGoogle = { ...currentGoogle, refresh: newRefresh };
            await writeJson(paths.openCodeAuthPath, { ...currentAuth, google: updatedGoogle });
          } else {
            diagnostics.push(`Gemini project not resolved: ${reason ?? "unknown reason"}`);
          }
        }

        if (projectId) {
          const quota = await fetchGeminiQuota(accessToken, projectId);
          if (quota?.buckets?.length) {
            const provider = normalizeGeminiOAuthUsage(quota);
            providers.push(provider);
            nextState.geminiProvider = provider;
            nextState.geminiLastFetchAt = now;
            oauthProviderPushed = true;
          }
        }
      } catch (error) {
        diagnostics.push(`Gemini quota fetch failed: ${getErrorMessage(error)}`);
      }

      if (!oauthProviderPushed) {
        const cliUsage = await loadGeminiCliUsage(env, dependencies);
        if (cliUsage.provider) {
          providers.push(cliUsage.provider);
        } else {
          providers.push(normalizeGeminiUsage());
        }
      }
    }
  } else {
    const cliUsage = await loadGeminiCliUsage(env, dependencies);
    if (cliUsage.provider) {
      providers.push(cliUsage.provider);
    } else if (resolveGoogleApiKey(googleAuth, env) || hasGeminiPluginConfiguration(openCodeConfig)) {
      providers.push(normalizeGeminiUsage());
    } else if (!cliUsage.detected) {
      // Gemini not configured anywhere (no OAuth, no API key, no plugin, no CLI):
      // that is a valid setup, not an error — stay silent. Real Gemini failures
      // still surface above ("Gemini quota fetch failed").
    }
  }

  return { providers, diagnostics };
}

module.exports = {
  normalizeGeminiUsage,
  normalizeGeminiCliUsage,
  loadGeminiCliUsage,
  parseGeminiCliQuota,
  extractJsonObject,
  findGeminiQuotaSnapshot,
  hasGeminiQuotaFields,
  isMissingCommandError,
  isGeminiCliUnavailableError,
  formatGeminiModelLabel,
  normalizeGeminiOAuthUsage,
  fetchGeminiQuota,
  loadGeminiUsage,
};
