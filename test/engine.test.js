// Behaviour tests for the live-usage engine. They pin what the engine does
// today (requests made, files written, diagnostics shown) so that internal
// restructuring cannot change it unnoticed.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { loadLiveUsage } = require("../src/lib/liveUsage");

const FUTURE = Date.now() + 3_600_000;
const PAST = Date.now() - 60_000;

const ANTHROPIC_USAGE = {
  five_hour: { utilization: 42, resets_at: new Date(FUTURE).toISOString() },
  seven_day: { utilization: 10, resets_at: new Date(FUTURE).toISOString() },
};
const CODEX_USAGE = {
  plan_type: "plus",
  rate_limit: {
    primary_window: { used_percent: 33, limit_window_seconds: 18000, reset_at: Math.floor(FUTURE / 1000) },
    limit_reached: false,
  },
};

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "ocu-engine-"));
}

function setup({ openCodeAuth = {}, codexAuth = null, claudeCreds = null } = {}) {
  const dir = tempDir();
  const paths = {
    openCodeAuthPath: path.join(dir, "auth.json"),
    openCodeConfigPath: path.join(dir, "opencode.json"),
    codexAuthPath: path.join(dir, "codex-auth.json"),
    claudeCodeCredentialsPath: path.join(dir, "claude-creds.json"),
    liveRefreshIntervalSeconds: 45,
  };
  fs.writeFileSync(paths.openCodeAuthPath, JSON.stringify(openCodeAuth));
  if (codexAuth) fs.writeFileSync(paths.codexAuthPath, JSON.stringify(codexAuth));
  if (claudeCreds) fs.writeFileSync(paths.claudeCodeCredentialsPath, JSON.stringify(claudeCreds));
  return { dir, paths };
}

const claudeOnly = (diagnostics) => diagnostics.filter((d) => d.startsWith("Claude "));

// No Gemini CLI on the test machine: every candidate command is missing.
const noGeminiCli = {
  execFileAsync: async () => {
    const error = new Error("spawn gemini ENOENT");
    error.code = "ENOENT";
    throw error;
  },
};

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

// Replaces global fetch with a router; records every call.
function stubFetch(t, routes) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    for (const [match, handler] of routes) {
      if (String(url).includes(match)) return handler(options, calls);
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}

const ANTHROPIC_USAGE_PATH = "/api/oauth/usage";
const CODEX_USAGE_PATH = "/backend-api/wham/usage";

test("Anthropic: ready token fetches usage and normalizes windows", async (t) => {
  const { paths } = setup({ openCodeAuth: { anthropic: { type: "oauth", access: "tok-a", refresh: "ref-a", expires: FUTURE } } });
  const calls = stubFetch(t, [[ANTHROPIC_USAGE_PATH, () => jsonResponse(200, ANTHROPIC_USAGE)]]);

  const result = await loadLiveUsage(paths, {}, {}, noGeminiCli);

  const claude = result.providers.find((p) => p.provider === "anthropic");
  assert.ok(claude, "anthropic provider present");
  assert.deepStrictEqual(claude.windows.map((w) => [w.label, w.percentUsed]), [["5h", 42], ["7d", 10]]);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].options.headers.Authorization, "Bearer tok-a");
  assert.deepStrictEqual(claudeOnly(result.diagnostics), []);
  assert.strictEqual(result.state.anthropicProvider.provider, "anthropic");
});

test("Anthropic: fresh shared cache from another window means no second request", async (t) => {
  const { paths } = setup({ openCodeAuth: { anthropic: { type: "oauth", access: "tok-a", expires: FUTURE } } });
  const calls = stubFetch(t, [[ANTHROPIC_USAGE_PATH, () => jsonResponse(200, ANTHROPIC_USAGE)]]);

  await loadLiveUsage(paths, {}, {}, noGeminiCli);
  const second = await loadLiveUsage(paths, {}, {}, noGeminiCli);

  assert.strictEqual(calls.length, 1, "only one HTTP call across two refreshes");
  assert.ok(second.providers.some((p) => p.provider === "anthropic"));
  assert.ok(fs.existsSync(path.join(path.dirname(paths.openCodeAuthPath), "claude-live-usage.json")));
});

test("Anthropic: expired token is refreshed, auth file keeps other keys", async (t) => {
  const { paths } = setup({
    openCodeAuth: { other: { keep: true }, anthropic: { type: "oauth", access: "old", refresh: "ref-a", expires: PAST } },
  });
  const calls = stubFetch(t, [
    ["/v1/oauth/token", () => jsonResponse(200, { access_token: "new", refresh_token: "ref-b", expires_in: 3600 })],
    [ANTHROPIC_USAGE_PATH, () => jsonResponse(200, ANTHROPIC_USAGE)],
  ]);

  const result = await loadLiveUsage(paths, {}, {}, noGeminiCli);

  assert.ok(result.providers.some((p) => p.provider === "anthropic"));
  const saved = JSON.parse(fs.readFileSync(paths.openCodeAuthPath, "utf8"));
  assert.deepStrictEqual(saved.other, { keep: true });
  assert.strictEqual(saved.anthropic.access, "new");
  assert.strictEqual(saved.anthropic.refresh, "ref-b");
  assert.strictEqual(calls.find((c) => c.url.includes(ANTHROPIC_USAGE_PATH)).options.headers.Authorization, "Bearer new");
});

test("Anthropic: 401 triggers one forced refresh and a retry", async (t) => {
  const { paths } = setup({ openCodeAuth: { anthropic: { type: "oauth", access: "stale", refresh: "ref-a", expires: FUTURE } } });
  let usageCalls = 0;
  stubFetch(t, [
    ["/v1/oauth/token", () => jsonResponse(200, { access_token: "fresh", expires_in: 3600 })],
    [ANTHROPIC_USAGE_PATH, (options) => {
      usageCalls += 1;
      return options.headers.Authorization === "Bearer fresh"
        ? jsonResponse(200, ANTHROPIC_USAGE)
        : jsonResponse(401, { error: "expired" });
    }],
  ]);

  const result = await loadLiveUsage(paths, {}, {}, noGeminiCli);

  assert.strictEqual(usageCalls, 2);
  assert.ok(result.providers.some((p) => p.provider === "anthropic"));
  assert.deepStrictEqual(claudeOnly(result.diagnostics), []);
});

test("Anthropic: 429 starts a 5 minute backoff and keeps the last known data", async (t) => {
  const { paths } = setup({ openCodeAuth: { anthropic: { type: "oauth", access: "tok-a", expires: FUTURE } } });
  const lastKnown = { provider: "anthropic", label: "Claude", windows: [], billing: null, limitReached: false };
  let usageCalls = 0;
  stubFetch(t, [[ANTHROPIC_USAGE_PATH, () => {
    usageCalls += 1;
    return jsonResponse(429, { error: "rate" });
  }]]);

  const first = await loadLiveUsage(paths, { anthropicProvider: lastKnown }, {}, noGeminiCli);
  assert.deepStrictEqual(claudeOnly(first.diagnostics), ["Claude rate limited; backing off for 5m"]);
  assert.ok(first.state.anthropicBackoffUntil > Date.now() + 4 * 60_000);
  assert.ok(first.providers.some((p) => p.provider === "anthropic"), "last known data kept");

  const second = await loadLiveUsage(paths, first.state, {}, noGeminiCli);
  assert.strictEqual(usageCalls, 1, "no request during backoff");
  assert.ok(second.diagnostics.includes("Claude rate limited; using backoff window"));
});

test("Anthropic: falls back to Claude Code credentials when OpenCode has none", async (t) => {
  const { paths } = setup({ claudeCreds: { claudeAiOauth: { accessToken: "cc-tok", expiresAt: FUTURE } } });
  const calls = stubFetch(t, [[ANTHROPIC_USAGE_PATH, () => jsonResponse(200, ANTHROPIC_USAGE)]]);

  const result = await loadLiveUsage(paths, {}, {}, noGeminiCli);

  assert.ok(result.providers.some((p) => p.provider === "anthropic"));
  assert.strictEqual(calls[0].options.headers.Authorization, "Bearer cc-tok");
});

test("Anthropic: server error shows a fetch diagnostic without the token", async (t) => {
  const { paths } = setup({ openCodeAuth: { anthropic: { type: "oauth", access: "secret-token-xyz", expires: FUTURE } } });
  stubFetch(t, [[ANTHROPIC_USAGE_PATH, () => jsonResponse(500, { error: "boom" })]]);

  const result = await loadLiveUsage(paths, {}, {}, noGeminiCli);

  assert.strictEqual(claudeOnly(result.diagnostics).length, 1);
  assert.match(claudeOnly(result.diagnostics)[0], /^Claude fetch failed: Anthropic 500/);
  assert.ok(!JSON.stringify(result).includes("secret-token-xyz"));
});

test("OpenAI: OpenCode token fetches Codex usage", async (t) => {
  const { paths } = setup({ openCodeAuth: { openai: { type: "oauth", access: "oa-tok", refresh: "oa-ref", expires: FUTURE } } });
  const calls = stubFetch(t, [[CODEX_USAGE_PATH, () => jsonResponse(200, CODEX_USAGE)]]);

  const result = await loadLiveUsage(paths, {}, {}, noGeminiCli);

  const codex = result.providers.find((p) => p.provider === "openai");
  assert.ok(codex);
  assert.strictEqual(codex.planType, "plus");
  assert.deepStrictEqual(codex.windows.map((w) => [w.label, w.percentUsed]), [["5h", 33]]);
  assert.strictEqual(calls[0].options.headers.Authorization, "Bearer oa-tok");
});

test("OpenAI: Codex CLI refresh token is used and both files are updated", async (t) => {
  const { paths } = setup({ codexAuth: { tokens: { access_token: "old", refresh_token: "cx-ref" }, extra: 1 } });
  stubFetch(t, [
    ["/oauth/token", () => jsonResponse(200, { access_token: "cx-new", refresh_token: "cx-ref2", expires_in: 3600 })],
    [CODEX_USAGE_PATH, () => jsonResponse(200, CODEX_USAGE)],
  ]);

  const result = await loadLiveUsage(paths, {}, {}, noGeminiCli);

  assert.ok(result.providers.some((p) => p.provider === "openai"));
  const saved = JSON.parse(fs.readFileSync(paths.codexAuthPath, "utf8"));
  assert.strictEqual(saved.tokens.access_token, "cx-new");
  assert.strictEqual(saved.tokens.refresh_token, "cx-ref2");
  assert.strictEqual(saved.extra, 1);
});

test("Nothing configured: no providers, no requests, only the Codex hint", async (t) => {
  const { paths } = setup();
  const calls = stubFetch(t, []);

  const result = await loadLiveUsage(paths, {}, {}, noGeminiCli);

  assert.deepStrictEqual(result.providers, []);
  assert.deepStrictEqual(result.diagnostics, ["Codex not configured"]);
  assert.strictEqual(calls.length, 0);
});

test("Gemini CLI quota is shown when the CLI answers", async (t) => {
  const { paths } = setup();
  stubFetch(t, []);
  const cliOutput = `Loaded cached credentials.\n${JSON.stringify({
    stats: { quota: { pooledRemaining: 250, pooledLimit: 1000, pooledResetTime: new Date(FUTURE).toISOString() } },
  })}`;
  const deps = { execFileAsync: async () => ({ stdout: cliOutput, stderr: "" }) };

  const result = await loadLiveUsage(paths, {}, {}, deps);

  const gemini = result.providers.find((p) => p.provider === "google");
  assert.ok(gemini, "gemini provider present");
  assert.strictEqual(gemini.estimateOnly, false);
  assert.deepStrictEqual(gemini.windows.map((w) => [w.label, w.percentUsed]), [["1d", 75]]);
});

test("Gemini OAuth: quota is fetched with the stored project and sorted by use", async (t) => {
  const { paths } = setup({
    openCodeAuth: { google: { type: "oauth", access: "g-tok", refresh: "g-ref|my-proj", expires: FUTURE } },
  });
  const calls = stubFetch(t, [["retrieveUserQuota", () => jsonResponse(200, {
    buckets: [
      { modelId: "gemini-2.5-flash", remainingFraction: 0.9, resetTime: new Date(FUTURE).toISOString() },
      { modelId: "gemini-2.5-pro", remainingFraction: 0.4, resetTime: new Date(FUTURE).toISOString() },
    ],
  })]]);

  const result = await loadLiveUsage(paths, {}, {}, noGeminiCli);

  const gemini = result.providers.find((p) => p.provider === "google");
  assert.ok(gemini);
  assert.deepStrictEqual(gemini.windows.map((w) => [w.label, w.percentUsed]), [["2.5 Pro", 60], ["2.5 Flash", 10]]);
  const quotaCall = calls.find((c) => c.url.includes("retrieveUserQuota"));
  assert.strictEqual(JSON.parse(quotaCall.options.body).project, "my-proj");
  assert.strictEqual(quotaCall.options.headers.Authorization, "Bearer g-tok");
  assert.ok(result.state.geminiLastFetchAt > 0);
});

test("Gemini OAuth: quota failure shows a diagnostic and falls back to the placeholder", async (t) => {
  const { paths } = setup({
    openCodeAuth: { google: { type: "oauth", access: "g-tok", refresh: "g-ref|my-proj", expires: FUTURE } },
  });
  stubFetch(t, [["retrieveUserQuota", () => jsonResponse(403, { error: "denied" })]]);

  const result = await loadLiveUsage(paths, {}, {}, noGeminiCli);

  assert.ok(result.diagnostics.some((d) => d.startsWith("Gemini quota fetch failed: Gemini quota 403")));
  const gemini = result.providers.find((p) => p.provider === "google");
  assert.strictEqual(gemini.estimateOnly, true);
});

test("A request that never answers times out with a diagnostic and frees the lease", async (t) => {
  const http = require("../src/lib/engineUtils").httpConfig;
  assert.ok(http, "engineUtils exposes httpConfig");
  const saved = http.timeoutMs;
  http.timeoutMs = 50;
  t.after(() => { http.timeoutMs = saved; });

  const { dir, paths } = setup({ openCodeAuth: { anthropic: { type: "oauth", access: "tok-a", expires: FUTURE } } });
  stubFetch(t, [[ANTHROPIC_USAGE_PATH, (options) => new Promise((resolve, reject) => {
    options.signal?.addEventListener("abort", () => reject(options.signal.reason));
  })]]);

  const started = Date.now();
  const result = await loadLiveUsage(paths, {}, {}, noGeminiCli);

  assert.ok(Date.now() - started < 2000, "did not hang");
  assert.deepStrictEqual(claudeOnly(result.diagnostics), ["Claude fetch failed: request timed out after 0.05s"]);
  assert.ok(!fs.existsSync(path.join(dir, "claude-live-usage.lock")), "lease released");
});
