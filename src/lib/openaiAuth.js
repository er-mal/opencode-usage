const {
  OPENAI_OAUTH_TOKEN_URL,
  OPENAI_OAUTH_CLIENT_ID,
} = require("../constants");
const { readJson, writeJson } = require("./json");
const { fetchWithTimeout, getErrorMessage, isTokenExpired } = require("./engineUtils");

let openaiRefreshInFlight = null;

function hasValidOpenAIAccess(openAIAuth) {
  return Boolean(
    openAIAuth?.access && Number.isFinite(openAIAuth?.expires) && !isTokenExpired(openAIAuth.expires),
  );
}

function getOpenAIRefreshTokens(openCodeAuth, codexAuth) {
  return [...new Set([openCodeAuth?.openai?.refresh, codexAuth?.tokens?.refresh_token].filter(Boolean))];
}

function getOpenAIAuthStatus(openCodeAuth, codexAuth, { forceRefresh = false } = {}) {
  const hasOpenCodeAccess = Boolean(openCodeAuth?.openai?.access);
  const hasCodexAccess = Boolean(codexAuth?.tokens?.access_token);

  if (!forceRefresh && hasValidOpenAIAccess(openCodeAuth?.openai)) {
    return "ready";
  }

  if (getOpenAIRefreshTokens(openCodeAuth, codexAuth).length) {
    return "refreshable";
  }

  if (!forceRefresh && hasCodexAccess) {
    return "ready";
  }

  if (hasOpenCodeAccess || hasCodexAccess) {
    return "expired";
  }

  return "not-configured";
}

function getCodexAuthDiagnostic(status) {
  if (status === "not-configured") return "Codex not configured";
  if (status === "expired") return "Codex auth expired";
  return null;
}

function getCodexAuthFailureDiagnostic(error) {
  const message = getErrorMessage(error);
  if (message.startsWith("OpenAI refresh")) {
    return `Codex auth refresh failed: ${message}`;
  }
  return `Codex auth failed: ${message}`;
}

async function refreshOpenAIAuth(openCodeAuthPath, codexAuthPath, openCodeAuth, codexAuth, refreshToken) {
  const response = await fetchWithTimeout(OPENAI_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: OPENAI_OAUTH_CLIENT_ID,
    }).toString(),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`OpenAI refresh ${response.status}: ${body.slice(0, 200)}`);
  }

  const json = await response.json();
  const expiresIn = Number(json.expires_in) || 3600;

  let nextOpenCodeAuth = openCodeAuth;
  if (openCodeAuth?.openai) {
    nextOpenCodeAuth = {
      ...(openCodeAuth ?? {}),
      openai: {
        ...(openCodeAuth?.openai ?? {}),
        type: "oauth",
        refresh: json.refresh_token ?? refreshToken,
        access: json.access_token,
        expires: Date.now() + expiresIn * 1000,
      },
    };
    await writeJson(openCodeAuthPath, nextOpenCodeAuth);
  }

  let nextCodexAuth = codexAuth;
  if (codexAuth?.tokens) {
    nextCodexAuth = {
      ...(codexAuth ?? {}),
      tokens: {
        ...(codexAuth?.tokens ?? {}),
        access_token: json.access_token,
        refresh_token: json.refresh_token ?? refreshToken,
        ...(json.id_token ? { id_token: json.id_token } : {}),
      },
      last_refresh: Date.now(),
    };
    await writeJson(codexAuthPath, nextCodexAuth);
  }

  return {
    token: json.access_token,
    openCodeAuth: nextOpenCodeAuth,
    codexAuth: nextCodexAuth,
  };
}

async function ensureOpenAIAuth(openCodeAuthPath, codexAuthPath, { forceRefresh = false } = {}) {
  const openCodeAuth = (await readJson(openCodeAuthPath)) ?? {};
  const codexAuth = (await readJson(codexAuthPath)) ?? {};

  const codexAccess = codexAuth?.tokens?.access_token;
  if (!forceRefresh && hasValidOpenAIAccess(openCodeAuth?.openai)) {
    return { token: openCodeAuth.openai.access, openCodeAuth, codexAuth, status: "ready" };
  }

  const refreshTokens = getOpenAIRefreshTokens(openCodeAuth, codexAuth);
  if (refreshTokens.length) {
    if (!openaiRefreshInFlight) {
      openaiRefreshInFlight = (async () => {
        let lastError = null;
        for (const refreshToken of refreshTokens) {
          try {
            return await refreshOpenAIAuth(openCodeAuthPath, codexAuthPath, openCodeAuth, codexAuth, refreshToken);
          } catch (error) {
            lastError = error;
          }
        }
        throw lastError ?? new Error("OpenAI refresh failed");
      })().finally(() => {
        openaiRefreshInFlight = null;
      });
    }

    return openaiRefreshInFlight;
  }

  if (!forceRefresh && codexAccess) {
    return { token: codexAccess, openCodeAuth, codexAuth, status: "ready" };
  }

  return {
    token: null,
    openCodeAuth,
    codexAuth,
    status: getOpenAIAuthStatus(openCodeAuth, codexAuth, { forceRefresh }),
  };
}

module.exports = {
  hasValidOpenAIAccess,
  getOpenAIRefreshTokens,
  getOpenAIAuthStatus,
  getCodexAuthDiagnostic,
  getCodexAuthFailureDiagnostic,
  refreshOpenAIAuth,
  ensureOpenAIAuth,
};
