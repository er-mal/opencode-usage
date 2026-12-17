const { fetchWithTimeout } = require("./engineUtils");
const {
  GEMINI_CODE_ASSIST_ENDPOINT,
  GOOGLE_OAUTH_TOKEN_URL,
} = require("../constants");
const { writeJson } = require("./json");

function normalizeGoogleApiKey(value) {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}


function isGeminiOAuthAuth(googleAuth) {
  return googleAuth?.type === "oauth" && Boolean(googleAuth?.refresh);
}

function parseGeminiRefreshParts(refresh) {
  const [refreshToken = "", projectId = "", managedProjectId = ""] = (refresh ?? "").split("|");
  return {
    refreshToken,
    projectId: projectId || undefined,
    managedProjectId: managedProjectId || undefined,
  };
}

function formatGeminiRefreshParts(refreshToken, projectId, managedProjectId) {
  if (!refreshToken) return "";
  if (!projectId && !managedProjectId) return refreshToken;
  return `${refreshToken}|${projectId ?? ""}|${managedProjectId ?? ""}`;
}

function resolveGeminiProjectId(googleAuth) {
  const parts = parseGeminiRefreshParts(googleAuth?.refresh);
  return parts.projectId || parts.managedProjectId || null;
}

function isGeminiAccessTokenExpired(googleAuth) {
  const EXPIRY_BUFFER_MS = 60_000;
  if (!googleAuth?.access) return true;
  if (typeof googleAuth.expires !== "number") return true;
  return googleAuth.expires <= Date.now() + EXPIRY_BUFFER_MS;
}

function resolveGoogleApiKey(googleAuth, env = process.env) {
  return normalizeGoogleApiKey(googleAuth?.key) || normalizeGoogleApiKey(env?.GOOGLE_API_KEY) || normalizeGoogleApiKey(env?.GEMINI_API_KEY);
}

function resolveGeminiOAuthClientCredentials(env = process.env) {
  const clientId = normalizeGoogleApiKey(env?.OTU_GEMINI_OAUTH_CLIENT_ID);
  const clientSecret = normalizeGoogleApiKey(env?.OTU_GEMINI_OAUTH_CLIENT_SECRET);
  return {
    clientId,
    clientSecret,
  };
}

function hasGeminiPluginConfiguration(openCodeConfig) {
  const projectId = normalizeGoogleProjectId(openCodeConfig?.provider?.google?.options?.projectId);
  if (!projectId) return false;

  const plugins = Array.isArray(openCodeConfig?.plugin) ? openCodeConfig.plugin : [];
  return plugins.some((plugin) => typeof plugin === "string" && plugin.includes("opencode-gemini-auth"));
}

function normalizeGoogleProjectId(value) {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

async function refreshGeminiAccessToken(authPath, auth, googleAuth, env = process.env) {
  const parts = parseGeminiRefreshParts(googleAuth.refresh);
  if (!parts.refreshToken) throw new Error("Gemini refresh token missing");

  const { clientId, clientSecret } = resolveGeminiOAuthClientCredentials(env);
  if (!clientId || !clientSecret) {
    throw new Error("Gemini refresh requires local OTU_GEMINI_OAUTH_CLIENT_ID and OTU_GEMINI_OAUTH_CLIENT_SECRET");
  }

  const response = await fetchWithTimeout(GOOGLE_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: parts.refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
    }).toString(),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Gemini token refresh ${response.status}: ${body.slice(0, 200)}`);
  }

  const json = await response.json();
  const expiresIn = Number(json.expires_in);
  const newRefreshToken = json.refresh_token ?? parts.refreshToken;
  const newRefresh = formatGeminiRefreshParts(newRefreshToken, parts.projectId, parts.managedProjectId);

  const updatedGoogle = {
    ...googleAuth,
    access: json.access_token,
    expires: Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : googleAuth.expires,
    refresh: newRefresh,
  };

  const updatedAuth = { ...auth, google: updatedGoogle };
  await writeJson(authPath, updatedAuth);
  return { accessToken: json.access_token, updatedAuth };
}

async function ensureGeminiAccessToken(authPath, auth, googleAuth, env = process.env) {
  if (!isGeminiAccessTokenExpired(googleAuth)) {
    return { accessToken: googleAuth.access };
  }
  return refreshGeminiAccessToken(authPath, auth, googleAuth, env);
}

async function fetchGeminiManagedProjectId(accessToken) {
  const response = await fetchWithTimeout(`${GEMINI_CODE_ASSIST_ENDPOINT}/v1internal:loadCodeAssist`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
      "X-Goog-Api-Client": "gl-node/22.17.0",
      "Client-Metadata": "ideType=IDE_UNSPECIFIED,platform=PLATFORM_UNSPECIFIED,pluginType=GEMINI",
    },
    body: JSON.stringify({
      metadata: {
        ideType: "IDE_UNSPECIFIED",
        platform: "PLATFORM_UNSPECIFIED",
        pluginType: "GEMINI",
      },
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    return { projectId: null, reason: `loadCodeAssist ${response.status}: ${body.slice(0, 120)}` };
  }

  const json = await response.json();
  const project = json?.cloudaicompanionProject;
  if (!project) {
    return { projectId: null, reason: "loadCodeAssist returned no cloudaicompanionProject" };
  }
  const id = typeof project === "string" ? project : (project?.id ?? null);
  return { projectId: id, reason: id ? null : "cloudaicompanionProject has no id field" };
}

module.exports = {
  normalizeGoogleApiKey,
  isGeminiOAuthAuth,
  parseGeminiRefreshParts,
  formatGeminiRefreshParts,
  resolveGeminiProjectId,
  isGeminiAccessTokenExpired,
  resolveGoogleApiKey,
  resolveGeminiOAuthClientCredentials,
  hasGeminiPluginConfiguration,
  normalizeGoogleProjectId,
  refreshGeminiAccessToken,
  ensureGeminiAccessToken,
  fetchGeminiManagedProjectId,
};
