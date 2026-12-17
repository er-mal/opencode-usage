const test = require("node:test");
const assert = require("node:assert");
const vm = require("node:vm");
const Module = require("module");
const o = Module._load;
Module._load = (r, ...a) => (r === "vscode" ? { window: {}, EventEmitter: class {} } : o(r, ...a));
const {
  buildViewModel, renderHtml, formatShortAge, formatResetShort, mapLimitLabel, resolveOpenSession,
} = require("../src/ui/dashboardWebview");

const NOW = 1_800_000_000_000;
const MIN = 60_000, H = 3_600_000, D = 86_400_000;

function snapshot(title = "Start") {
  return {
    refreshedAt: NOW,
    usageLimits: {
      workspace: "Personal",
      rolling: { percent: 4, resetsAt: Date.now() + 3 * H + 58 * MIN + 30_000 },
      weekly: { percent: 15, resetsAt: Date.now() + 4 * D + 9 * H + 5 * MIN },
      monthly: { percent: 44, resetsAt: Date.now() + 22 * D + 23 * H + 5 * MIN },
    },
    sessions: [
      { id: "ses_abc123", title, timeUpdated: Date.now() - 22 * H, timeCreated: Date.now() - 30 * H, totalTokens: 172500,
        cacheReadTokens: 1_100_000, cost: 0.5, directory: "/x", summaryAdditions: 0, summaryDeletions: 0 },
    ],
  };
}

function extractScript(html) {
  const m = html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/);
  assert.ok(m, "inline script present");
  return m[1];
}

test("short ages", () => {
  assert.strictEqual(formatShortAge(NOW - 30_000, NOW), "now");
  assert.strictEqual(formatShortAge(NOW - 5 * MIN, NOW), "5m");
  assert.strictEqual(formatShortAge(NOW - 22 * H, NOW), "22h");
  assert.strictEqual(formatShortAge(NOW - 30 * H, NOW), "1d");
});

test("reset formats keep two largest units", () => {
  assert.strictEqual(formatResetShort(NOW + 3 * H + 58 * MIN, NOW), "in 3h 58m");
  assert.strictEqual(formatResetShort(NOW + 4 * D + 9 * H + 7 * MIN, NOW), "in 4d 9h");
  assert.strictEqual(formatResetShort(NOW + 22 * D + 23 * H + 1 * MIN, NOW), "in 22d 23h");
  assert.strictEqual(formatResetShort(NOW + 12 * MIN + 5000, NOW), "in 12m");
});

test("label mapping and view model", () => {
  assert.strictEqual(mapLimitLabel("Rolling 5h"), "5-hour limit");
  assert.strictEqual(mapLimitLabel("Weekly"), "Weekly limit");
  assert.strictEqual(mapLimitLabel("Monthly"), "Monthly limit");
  assert.strictEqual(mapLimitLabel("Other"), "Other");
  const v = buildViewModel(snapshot());
  assert.deepStrictEqual(v.windows.map((w) => w.label), ["5-hour limit", "Weekly limit", "Monthly limit"]);
  assert.match(v.windows[0].resetText, /^in 3h 5\dm$|^in 3h 58m$/);
  assert.ok(!/resets/.test(JSON.stringify(v.windows)));
  assert.strictEqual(v.sessions[0].age, "22h");
});

test("data block precedes inline script", () => {
  const html = renderHtml(buildViewModel(snapshot()), "abc123");
  const data = html.indexOf('id="otu-data"');
  const script = html.indexOf("<script nonce=");
  assert.ok(data > -1 && script > -1);
  assert.ok(data < script);
});

test("hostile title only appears escaped", () => {
  const evil = "<img src=x onerror=alert(1)>";
  const html = renderHtml(buildViewModel(snapshot(evil)), "abc123");
  assert.ok(!html.includes(evil));
  assert.ok(html.includes("\\u003cimg"));
});

test("footer grid CSS and CSP present", () => {
  const html = renderHtml(buildViewModel(snapshot()), "abc123");
  assert.match(html, /#limits \{\s*display: grid;\s*grid-template-columns: max-content minmax\(40px, 1fr\) max-content max-content;/);
  assert.match(html, /\.limit \{ display: contents; \}/);
  assert.match(html, /position: sticky;\s*bottom: 0/);
  assert.match(html, /border-top: 1px solid var\(--vscode-panel-border\)/);
  assert.match(html, /style-src-attr 'unsafe-inline'/);
  assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(html.split("</style>")[0]), "no hex colours");
});

test("inline script runs against a fake DOM and renders output escaped", () => {
  const evil = "<img src=x onerror=alert(1)>";
  const html = renderHtml(buildViewModel(snapshot(evil)), "abc123");
  const json = html.match(/<script type="application\/json" id="otu-data">([\s\S]*?)<\/script>/)[1];
  const els = {};
  const el = (id) => (els[id] ??= { innerHTML: "", textContent: "", scrollTop: 0 });
  el("otu-data").textContent = json;
  const sandbox = {
    document: { getElementById: el },
    window: { addEventListener() {} },
  };
  vm.runInNewContext(extractScript(html), sandbox);
  assert.ok(els.sessionlist.innerHTML.includes("&lt;img"));
  assert.ok(!els.sessionlist.innerHTML.includes(evil));
  assert.ok(els.limits.innerHTML.includes("5-hour limit"));
  assert.ok(els.limits.innerHTML.includes("Monthly limit"));
  assert.ok(els.sessionbar.innerHTML.includes("&lt;img"));
});

function richSnapshot(diagnostics) {
  const { fakeSnapshot } = require("./helpers/treeHarness");
  return { ...snapshot(), ...fakeSnapshot(), ...snapshot(), diagnostics, historyWindow: "24h" };
}
const ALL = { showBilling: true, showTokens: true, showEstimated7h: true, showDiagnostics: true };

test("sections absent when all settings false or unset", () => {
  assert.deepStrictEqual(buildViewModel(richSnapshot(["x"]), {}).sections, []);
  assert.deepStrictEqual(buildViewModel(richSnapshot(["x"])).sections, []);
  const off = { showBilling: false, showTokens: false, showEstimated7h: false, showDiagnostics: false };
  assert.deepStrictEqual(buildViewModel(richSnapshot(["x"]), off).sections, []);
});

test("sections present in order when enabled", () => {
  const v = buildViewModel(richSnapshot(["boom"]), ALL);
  assert.deepStrictEqual(v.sections.map((s) => s.id), ["billing", "tokens", "estimated7h", "diagnostics"]);
  assert.deepStrictEqual(v.sections.map((s) => s.title), ["Billing", "Tokens", "Estimated 7h", "Diagnostics"]);
  const tokens = v.sections[1].rows.map((r) => r.label);
  assert.ok(tokens.includes("Cache-read tokens"));
});

test("diagnostics section absent with zero diagnostics", () => {
  const v = buildViewModel(richSnapshot([]), ALL);
  assert.deepStrictEqual(v.sections.map((s) => s.id), ["billing", "tokens", "estimated7h"]);
});

function runScript(vmodel, api) {
  const html = renderHtml(vmodel, "abc123");
  const json = html.match(/<script type="application\/json" id="otu-data">([\s\S]*?)<\/script>/)[1];
  const els = {};
  const el = (id) => (els[id] ??= { innerHTML: "", textContent: "", scrollTop: 0 });
  el("otu-data").textContent = json;
  vm.runInNewContext(extractScript(html), {
    document: { getElementById: el }, window: { addEventListener() {} }, acquireVsCodeApi: () => api,
  });
  return { html, els };
}

test("diagnostic markup is escaped in output; tokens section restored open", () => {
  const api = { getState() { return { open: ["tokens"] }; }, setState() {}, postMessage() {} };
  const v = buildViewModel(richSnapshot(["<b>x</b>"]), ALL);
  const { html, els } = runScript(v, api);
  assert.ok(!html.includes("<b>x</b>"));
  assert.ok(els.sections.innerHTML.includes("&lt;b&gt;x&lt;/b&gt;"));
  assert.ok(!els.sections.innerHTML.includes("<b>x</b>"));
  assert.match(els.sections.innerHTML, /<details class="sec" data-id="tokens" open>/);
  assert.match(els.sections.innerHTML, /<details class="sec" data-id="billing">/);
  assert.match(els.sections.innerHTML, /<summary>Diagnostics<\/summary>/);
  assert.match(html, /details\.sec \{[^}]*\}/);
  assert.match(html.split("</style>")[0], /srow\.warning \.sl \{ color: var\(--vscode-editorWarning-foreground\)/);
});

test("sections sit inside the scroll area, not the sticky footer", () => {
  const html = renderHtml(buildViewModel(richSnapshot([]), ALL), "abc123");
  const body = html.slice(html.indexOf("<body>"));
  assert.ok(body.indexOf('id="sections"') < body.indexOf('class="footer"'));
  assert.match(body, /<div class="sessions" id="sessions">.*id="sections"/);
});

test("defaults render sessions and limits, no card, no extra sections", () => {
  const v = buildViewModel(richSnapshot(["boom"]));
  assert.deepStrictEqual(v.show, { sessions: true, card: false, limits: true });
  assert.deepStrictEqual(v.sections, []);
  const { html, els } = runScript(v, null);
  assert.ok(html.includes('class="footer"') && html.includes('id="limits"') && !html.includes('id="sessionbar"'));
  assert.ok(els.sessionlist.innerHTML.includes("Start"));
  assert.ok(els.limits.innerHTML.includes("5-hour limit"));
  assert.strictEqual(els.sections.innerHTML, "");
});

test("each part toggle removes only its part", () => {
  const sessionsOff = runScript(buildViewModel(richSnapshot([]), { showSessions: false, showSessionCard: true }), null);
  assert.strictEqual(sessionsOff.els.sessionlist.innerHTML, "");
  assert.ok(sessionsOff.html.includes('id="limits"') && sessionsOff.html.includes('id="sessionbar"'));

  const cardOff = runScript(buildViewModel(richSnapshot([]), {}), null);
  assert.ok(!cardOff.html.includes('id="sessionbar"'));
  assert.ok(cardOff.html.includes('id="limits"') && cardOff.els.sessionlist.innerHTML.includes("Start"));

  const limitsOff = runScript(buildViewModel(richSnapshot([]), { showLimits: false, showSessionCard: true }), null);
  assert.ok(!limitsOff.html.includes('id="limits"'));
  assert.ok(limitsOff.html.includes('id="sessionbar"') && limitsOff.els.sessionlist.innerHTML.includes("Start"));
});

test("footer is not rendered when card and limits are both off", () => {
  const v = buildViewModel(richSnapshot([]), { showSessionCard: false, showLimits: false });
  assert.strictEqual(v.footerVisible, false);
  const { html, els } = runScript(v, null);
  assert.ok(!html.includes('<div class="footer">') && !html.includes('id="limits"') && !html.includes('id="sessionbar"'));
  assert.ok(els.sessionlist.innerHTML.includes("Start"));
});

test("card hides $0 cost, shows real cost; workspace only as hover text", () => {
  const snap = richSnapshot([]);
  snap.sessions[0].cost = 0;
  const free = runScript(buildViewModel(snap, { showSessionCard: true }), null);
  assert.ok(!free.els.sessionbar.innerHTML.includes("$"));
  snap.sessions[0].cost = 1.25;
  const paid = runScript(buildViewModel(snap, { showSessionCard: true }), null);
  assert.ok(paid.els.sessionbar.innerHTML.includes("$1.25"));
  const v = buildViewModel(snap);
  if (v.workspace) {
    const html = free.html;
    assert.ok(!html.includes('class="ws'));
    assert.ok(html.includes(`title="OpenCode workspace: `));
  }
});

test("resolveOpenSession: only known, well-formed ids open, cwd comes from our own list", () => {
  const sessions = [{ id: "ses_abc123", title: "Start", directory: "/Users/x/proj" }, { id: "ses_nodir", title: "T", directory: "relative" }];
  assert.deepStrictEqual(resolveOpenSession({ type: "otu-open-session", id: "ses_abc123" }, sessions), { id: "ses_abc123", title: "Start", cwd: "/Users/x/proj" });
  assert.strictEqual(resolveOpenSession({ type: "otu-open-session", id: "ses_nodir" }, sessions).cwd, undefined);
  for (const bad of ["ses_zzz", "ses_abc123; rm -rf ~", "$(id)", "", 5, null, "a".repeat(81)]) {
    assert.strictEqual(resolveOpenSession({ type: "otu-open-session", id: bad }, sessions), null, String(bad));
  }
  const hostile = "ses_1; rm -rf ~";
  assert.strictEqual(resolveOpenSession({ type: "otu-open-session", id: hostile }, [{ id: hostile, title: "x", directory: "/x" }]), null, "format check alone must reject");
  assert.strictEqual(resolveOpenSession({ type: "other", id: "ses_abc123" }, sessions), null);
  assert.strictEqual(resolveOpenSession(null, sessions), null);
  assert.strictEqual(resolveOpenSession({ type: "otu-open-session", id: "ses_abc123" }, null), null);
});

test("session rows carry the id; a click on a row posts an open message", () => {
  const posted = [];
  const api = { getState() { return {}; }, setState() {}, postMessage(m) { posted.push(m); } };
  const html = renderHtml(buildViewModel(snapshot(), {}), "abc123");
  const json = html.match(/<script type="application\/json" id="otu-data">([\s\S]*?)<\/script>/)[1];
  const els = {}; const handlers = {};
  const el = (id) => (els[id] ??= { innerHTML: "", textContent: "", scrollTop: 0, addEventListener(t, fn) { handlers[id + ":" + t] = fn; } });
  el("otu-data").textContent = json;
  vm.runInNewContext(extractScript(html), { document: { getElementById: el }, window: { addEventListener() {} }, acquireVsCodeApi: () => api });
  assert.match(els.sessionlist.innerHTML, /class="row" data-sid="ses_abc123" role="button" tabindex="0"/);
  assert.match(els.sessionlist.innerHTML, /class="row-metrics" data-sid="ses_abc123"/);
  const row = { getAttribute: (n) => (n === "data-sid" ? "ses_abc123" : null) };
  handlers["sessionlist:click"]({ target: { closest: () => row } });
  handlers["sessionlist:keydown"]({ key: "Enter", preventDefault() {}, target: { closest: () => row } });
  handlers["sessionlist:keydown"]({ key: "a", preventDefault() {}, target: { closest: () => row } });
  handlers["sessionlist:click"]({ target: { closest: () => null } });
  assert.strictEqual(JSON.stringify(posted.filter((m) => m.type === "otu-open-session")), JSON.stringify([{ type: "otu-open-session", id: "ses_abc123" }, { type: "otu-open-session", id: "ses_abc123" }]));
});
