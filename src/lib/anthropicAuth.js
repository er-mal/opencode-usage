const {
  ANTHROPIC_OAUTH_TOKEN_URL,
  ANTHROPIC_OAUTH_CLIENT_ID,
} = require("../constants");
const { readJson, writeJson } = require("./json");
const { fetchWithTimeout, getErrorMessage, isTokenExpired } = require("./engineUtils");

let anthropicRefreshInFlight = null;

function getAnthropicAuthStatus(auth, { forceRefresh = false } = {}) {
  const anthropic = auth?.anthropic;
  const hasAccess = Boolean(anthropic?.access);

  if (!forceRefresh && hasAccess && !isTokenExpired(anthropic?.expires)) {
    return "ready";
  }

  if (anthropic?.refresh) {
    return "refreshable";
  }

  if (hasAccess) {
    return "expired";
  }

  return "not-configured";
}

function getClaudeCodeCredentialsStatus(credentials, { forceRefresh = false } = {}) {
  const oauth = credentials?.claudeAiOauth;
  const hasAccess = Boolean(oauth?.accessToken);

  if (!forceRefresh && hasAccess && !isTokenExpired(oauth?.expiresAt)) {
    return "ready";
  }

  if (oauth?.refreshToken) {
    return "refreshable";
  }

  if (hasAccess) {
    return "expired";
  }

  return "not-configured";
}

function toAnthropicAuthFromClaudeCode(credentials) {
  const oauth = credentials?.claudeAiOauth;
  if (!oauth?.accessToken) return null;
  return {
    type: "oauth",
    access: oauth.accessToken,
    refresh: oauth.refreshToken,
    expires: oauth.expiresAt,
  };
}

function getAnthropicAuthFailureDiagnostic(error) {
  const message = getErrorMessage(error);
  if (message.startsWith("Anthropic refresh")) {
    return `Claude auth refresh failed: ${message}`;
  }
  return `Claude auth failed: ${message}`;
}

async function refreshAnthropicAuth(authPath, auth) {
  const refreshToken = auth?.anthropic?.refresh;
  if (!refreshToken) throw new Error("Anthropic refresh token missing");

  const response = await fetchWithTimeout(ANTHROPIC_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: ANTHROPIC_OAUTH_CLIENT_ID,
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Anthropic refresh ${response.status}: ${body.slice(0, 200)}`);
  }

  const json = await response.json();
  const expiresIn = Number(json.expires_in);
  const updated = {
    ...(auth ?? {}),
    anthropic: {
      ...(auth?.anthropic ?? {}),
      type: "oauth",
      refresh: json.refresh_token ?? refreshToken,
      access: json.access_token,
      expires: Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : undefined,
    },
  };
  await writeJson(authPath, updated);
  return updated;
}

async function refreshClaudeCodeAnthropicCredentials(credentialsPath, credentials) {
  const oauth = credentials?.claudeAiOauth;
  const refreshToken = oauth?.refreshToken;
  if (!refreshToken) throw new Error("Claude Code refresh token missing");

  const response = await fetchWithTimeout(ANTHROPIC_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: ANTHROPIC_OAUTH_CLIENT_ID,
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Claude Code refresh ${response.status}: ${body.slice(0, 200)}`);
  }

  const json = await response.json();
  const expiresIn = Number(json.expires_in);
  const updated = {
    ...(credentials ?? {}),
    claudeAiOauth: {
      ...(oauth ?? {}),
      accessToken: json.access_token,
      refreshToken: json.refresh_token ?? refreshToken,
      expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : undefined,
    },
  };
  await writeJson(credentialsPath, updated);
  return updated;
}

async function ensureClaudeCodeAnthropicAuth(credentialsPath, { forceRefresh = false } = {}) {
  if (!credentialsPath) {
    return { auth: null, status: "not-configured", refreshed: false };
  }

  const credentials = (await readJson(credentialsPath)) ?? {};
  const status = getClaudeCodeCredentialsStatus(credentials, { forceRefresh });
  if (status === "ready") {
    return { auth: toAnthropicAuthFromClaudeCode(credentials), status, refreshed: false };
  }
  if (status !== "refreshable") {
    return { auth: toAnthropicAuthFromClaudeCode(credentials), status, refreshed: false };
  }

  const refreshedCredentials = await refreshClaudeCodeAnthropicCredentials(credentialsPath, credentials);
  return { auth: toAnthropicAuthFromClaudeCode(refreshedCredentials), status: "ready", refreshed: true };
}

async function ensureAnthropicAuth(authPath, { forceRefresh = false, claudeCodeCredentialsPath = null } = {}) {
  const auth = (await readJson(authPath)) ?? {};
  const status = getAnthropicAuthStatus(auth, { forceRefresh });
  if (status === "ready") {
    return { auth, status, refreshed: false };
  }

  let openCodeRefreshError = null;
  if (status === "refreshable") {
    try {
      if (!anthropicRefreshInFlight) {
        anthropicRefreshInFlight = refreshAnthropicAuth(authPath, auth).finally(() => {
          anthropicRefreshInFlight = null;
        });
      }

      const refreshedAuth = await anthropicRefreshInFlight;
      return { auth: refreshedAuth, status: "ready", refreshed: true };
    } catch (error) {
      openCodeRefreshError = error;
    }
  }

  try {
    const claudeCodeResult = await ensureClaudeCodeAnthropicAuth(claudeCodeCredentialsPath, { forceRefresh });
    if (claudeCodeResult.auth?.access) {
      return {
        auth: {
          ...(auth ?? {}),
          anthropic: claudeCodeResult.auth,
        },
        status: "ready",
        refreshed: claudeCodeResult.refreshed,
        source: "claude-code",
      };
    }
  } catch (error) {
    if (!openCodeRefreshError) throw error;
  }

  if (openCodeRefreshError) throw openCodeRefreshError;
  return { auth, status, refreshed: false };
}

module.exports = {
  getAnthropicAuthStatus,
  getClaudeCodeCredentialsStatus,
  toAnthropicAuthFromClaudeCode,
  getAnthropicAuthFailureDiagnostic,
  refreshAnthropicAuth,
  refreshClaudeCodeAnthropicCredentials,
  ensureClaudeCodeAnthropicAuth,
  ensureAnthropicAuth,
};
