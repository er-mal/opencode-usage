const vscode = require("vscode");
const crypto = require("node:crypto");
const rowBuilders = require("../lib/dashboardRows");
const { formatCompact, formatCurrency, formatNumber, formatRelativeAge, formatReset } = require("../lib/time");

const WEBVIEW_ID = "opencodeTokenUsage.usagePanel";
const USAGE_VIEW_SECTION = "opencodeTokenUsage.usageView";
const USAGE_VIEW_DEFAULTS = {
  showSessions: true,
  showSessionCard: false,
  showLimits: true,
  showBilling: false,
  showTokens: false,
  showEstimated7h: false,
  showDiagnostics: false,
};

function readUsageViewOptions() {
  const config = vscode.workspace.getConfiguration(USAGE_VIEW_SECTION);
  const options = {};
  for (const [key, fallback] of Object.entries(USAGE_VIEW_DEFAULTS)) options[key] = Boolean(config.get(key, fallback));
  return options;
}

const heading = (label) => ({ label, description: "", tooltip: label, kind: "heading" });

// Optional collapsible sections, same rows as the classic tree view.
function buildSections(snapshot, options = {}) {
  const sections = [];
  const add = (id, title, rows) => { if (rows.length) sections.push({ id, title, rows }); };
  if (options.showBilling) {
    add("billing", "Billing", [
      heading("Live"), ...rowBuilders.buildBillingRows(snapshot),
      heading("Monthly"), ...rowBuilders.buildMonthlyBillingRows(snapshot),
    ]);
  }
  if (options.showTokens) {
    add("tokens", "Tokens", [
      heading("Monthly"), ...rowBuilders.buildMonthlyTokenRows(snapshot),
      heading("Local history"), ...rowBuilders.buildHistoryRows(snapshot),
    ]);
  }
  if (options.showEstimated7h) {
    add("estimated7h", "Estimated 7h", rowBuilders.buildEstimatedSevenHourRows(snapshot));
  }
  if (options.showDiagnostics && (snapshot.diagnostics ?? []).length) {
    add("diagnostics", "Diagnostics", rowBuilders.buildDiagnosticsRows(snapshot));
  }
  return sections;
}

// Traffic-light palette, same thresholds as the tree view.
function usageColor(percent) {
  const p = Number(percent) || 0;
  if (p >= 80) return "var(--vscode-charts-red)";
  if (p >= 50) return "var(--vscode-charts-yellow)";
  return "var(--vscode-charts-green)";
}

function sessionDotColor(session, isCurrent) {
  if (isCurrent) return "var(--vscode-charts-yellow)";
  const age = Date.now() - session.timeUpdated;
  if (age < 60 * 60 * 1000) return "var(--vscode-charts-green)";
  if (age < 24 * 60 * 60 * 1000) return "var(--vscode-charts-blue)";
  return "";
}

const LIMIT_LABELS = { "Rolling 5h": "5-hour limit", Weekly: "Weekly limit", Monthly: "Monthly limit" };

function mapLimitLabel(label) {
  return LIMIT_LABELS[label] ?? label;
}

// "22h", "1d", "5m", "now": one unit, for the session list.
function formatShortAge(timestamp, now = Date.now()) {
  if (!Number.isFinite(timestamp)) return "";
  const minutes = Math.floor(Math.max(0, now - timestamp) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

// "in 3h 58m", "in 4d 9h", "in 12m": the two largest units only.
function formatResetShort(resetValue, now = Date.now()) {
  const full = formatReset(resetValue, now);
  if (full === "unknown") return "";
  if (full === "now") return "now";
  return `in ${full.split(" ").slice(0, 2).join(" ")}`;
}

// Pure view-model: every display string is computed node-side so the webview
// script only wires strings into the DOM.
function buildViewModel(snapshot, rawOptions = {}) {
  const options = { ...USAGE_VIEW_DEFAULTS };
  for (const key of Object.keys(USAGE_VIEW_DEFAULTS)) if (typeof rawOptions[key] === "boolean") options[key] = rawOptions[key];
  const limits = snapshot.usageLimits;
  const windows = [];
  if (limits) {
    for (const [label, window] of [
      ["Rolling 5h", limits.rolling],
      ["Weekly", limits.weekly],
      ["Monthly", limits.monthly],
    ]) {
      if (!window) continue;
      windows.push({
        label: mapLimitLabel(label),
        percent: window.percent,
        color: usageColor(window.percent),
        resetText: window.resetsAt ? formatResetShort(window.resetsAt) : "",
      });
    }
  }

  const sessions = (snapshot.sessions ?? []).map((session, index) => {
    const metrics = [`${formatCompact(session.totalTokens)} tok`];
    if (session.cacheReadTokens > 0) metrics.push(`cache ${formatCompact(session.cacheReadTokens)}`);
    if (session.cost > 0) metrics.push(formatCurrency(session.cost));
    return {
      id: session.id,
      title: session.title || "Untitled session",
      age: session.timeUpdated ? formatShortAge(session.timeUpdated) : "",
      metrics: metrics.join(" · "),
      dot: sessionDotColor(session, index === 0),
      tooltip: [
        session.title || "Untitled session",
        session.directory || "",
        `${formatNumber(session.totalTokens)} tokens (cache read ${formatNumber(session.cacheReadTokens)})`,
        `${formatCurrency(session.cost)} · updated ${session.timeUpdated ? formatRelativeAge(session.timeUpdated) : "?"} ago`,
      ]
        .filter(Boolean)
        .join("\n"),
    };
  });

  const current = (snapshot.sessions ?? [])[0] ?? null;
  const sessionCard = current
    ? {
        title: current.title || "Untitled session",
        cost: Number(current.cost) > 0 ? formatCurrency(current.cost) : "",
        tokens: formatCompact(current.totalTokens),
        cacheReads: formatCompact(current.cacheReadTokens),
        elapsed: current.timeCreated ? formatShortAge(current.timeCreated) : "—",
        lines: current.summaryAdditions > 0 || current.summaryDeletions > 0
          ? `+${current.summaryAdditions} −${current.summaryDeletions}`
          : "",
      }
    : null;

  return {
    show: { sessions: options.showSessions, card: options.showSessionCard, limits: options.showLimits },
    footerVisible: options.showSessionCard || options.showLimits,
    limitsReady: Boolean(limits) && windows.length > 0,
    windows,
    workspace: limits?.workspace ?? "",
    sessions,
    sessionCard,
    sections: buildSections(snapshot, options),
    refreshed: snapshot.refreshedAt ? `${formatRelativeAge(snapshot.refreshedAt)} ago` : "",
  };
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderHtml(viewModel, nonce) {
  // JSON inside <script type="application/json"> is raw text (not entity-decoded),
  // so only "<" needs escaping — as \u003c, which is valid JSON and prevents
  // "</script>" breakout.
  const data = JSON.stringify(viewModel).replace(/</g, "\\u003c");
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; style-src-attr 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style nonce="${nonce}">
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    background: var(--vscode-sideBar-background);
    color: var(--vscode-foreground);
    font-family: var(--vscode-font-family);
    font-size: 13px;
    height: 100vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .muted { color: var(--vscode-descriptionForeground); }
  .sessions {
    flex: 1 1 auto;
    overflow-y: auto;
    padding: 4px 0 6px;
    min-height: 0;
    scrollbar-width: thin;
  }
  .row[data-sid], .row-metrics[data-sid] { cursor: pointer; }
  .row:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 22px;
    padding: 0 14px;
    min-width: 0;
  }
  @media (hover: hover) and (pointer: fine) {
    .row:hover { background: var(--vscode-list-hoverBackground); }
  }
  .dot { width: 7px; height: 7px; border-radius: 50%; flex: 0 0 auto; }
  .row-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .row-age { flex: 0 0 auto; white-space: nowrap; color: var(--vscode-descriptionForeground); font-variant-numeric: tabular-nums; }
  .row-metrics {
    padding: 0 14px 4px 29px;
    font-size: 11px;
    color: var(--vscode-descriptionForeground);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  details.sec { border-top: 1px solid var(--vscode-panel-border); margin-top: 6px; }
  details.sec summary {
    display: flex; align-items: center; gap: 4px; min-height: 24px; padding: 0 14px;
    font-size: 13px; cursor: pointer; list-style: none; user-select: none;
  }
  details.sec summary::-webkit-details-marker { display: none; }
  details.sec summary::before {
    content: ""; width: 6px; height: 6px; flex: 0 0 auto; margin-right: 4px;
    border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor;
    transform: rotate(-45deg);
  }
  details.sec[open] summary::before { transform: rotate(45deg); }
  details.sec summary:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  @media (hover: hover) and (pointer: fine) {
    details.sec summary:hover { background: var(--vscode-list-hoverBackground); }
  }
  .srow { display: flex; align-items: center; gap: 8px; height: 20px; padding: 0 14px 0 28px; min-width: 0; font-size: 12px; }
  .srow .sl { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .srow .sd { flex: 0 1 auto; min-width: 0; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: right; color: var(--vscode-descriptionForeground); font-variant-numeric: tabular-nums; }
  .srow.warning .sl { color: var(--vscode-editorWarning-foreground); }
  .srow.heading .sl { color: var(--vscode-descriptionForeground); font-size: 11px; }
  .empty { padding: 8px 14px; color: var(--vscode-descriptionForeground); }
  .footer {
    position: sticky;
    bottom: 0;
    flex: 0 0 auto;
    border-top: 1px solid var(--vscode-panel-border);
    background: var(--vscode-sideBar-background);
    padding: 8px 14px 10px;
    min-width: 0;
  }
  .ws { font-size: 11px; margin-bottom: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card { display: flex; align-items: center; gap: 8px; min-width: 0; margin-bottom: 8px; font-size: 12px; }
  .card .t { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card .s { flex: 0 0 auto; white-space: nowrap; font-variant-numeric: tabular-nums; }
  /* One grid for all limit rows so the columns line up across rows. */
  #limits {
    display: grid;
    grid-template-columns: max-content minmax(40px, 1fr) max-content max-content;
    align-items: center;
    column-gap: 12px;
    row-gap: 6px;
  }
  .limit { display: contents; }
  .limit-label { white-space: nowrap; }
  .track { height: 4px; border-radius: 2px; position: relative; overflow: hidden; }
  .track::before { content: ""; position: absolute; inset: 0; background: currentColor; opacity: 0.2; }
  .fill { position: relative; height: 100%; border-radius: 2px; transition: width 400ms cubic-bezier(0.23, 1, 0.32, 1); }
  .limit-pct { text-align: right; font-variant-numeric: tabular-nums; }
  .limit-reset { text-align: right; white-space: nowrap; color: var(--vscode-descriptionForeground); font-variant-numeric: tabular-nums; }
  @media (max-width: 300px) {
    .row { padding: 0 10px; }
    .row-metrics { padding-left: 25px; }
    .footer { padding: 7px 10px 8px; }
    #limits { column-gap: 8px; }
  }
</style>
</head>
<body>
  <div class="sessions" id="sessions"><div id="sessionlist"></div><div id="sections"></div></div>
  ${viewModel.footerVisible ? `<div class="footer"${viewModel.workspace ? ` title="OpenCode workspace: ${escapeHtml(viewModel.workspace)}"` : ""}>
    ${viewModel.show.card ? '<div id="sessionbar"></div>' : ""}
    ${viewModel.show.limits ? '<div id="limits"></div>' : ""}
  </div>` : ""}
  <script type="application/json" id="otu-data">${data}</script>
  <script nonce="${nonce}">
    const api = typeof acquireVsCodeApi === "function" ? acquireVsCodeApi() : null;
    const saved = api && api.getState ? api.getState() : null;
    const openIds = new Set(saved && Array.isArray(saved.open) ? saved.open : []);
    const initial = JSON.parse(document.getElementById("otu-data").textContent);
    render(initial);
    if (api) api.postMessage({ type: "otu-ready" });
    window.addEventListener("message", (event) => {
      if (event.data && event.data.type === "otu-update") render(event.data.viewModel);
    });
    const sessionListEl = document.getElementById("sessionlist");
    if (sessionListEl && sessionListEl.addEventListener) {
      const openFrom = (event) => {
        const row = event.target && event.target.closest ? event.target.closest("[data-sid]") : null;
        if (row && api) api.postMessage({ type: "otu-open-session", id: row.getAttribute("data-sid") });
      };
      sessionListEl.addEventListener("click", openFrom);
      sessionListEl.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openFrom(event); }
      });
    }
    function render(vm) {
      const list = document.getElementById("sessions");
      const scroll = list.scrollTop;
      const limitsEl = document.getElementById("limits");
      if (limitsEl) limitsEl.innerHTML = vm.limitsReady
        ? vm.windows.map((w) => \`
            <div class="limit">
              <span class="limit-label">\${esc(w.label)}</span>
              <div class="track" style="color:\${w.color}"><div class="fill" style="width:\${Math.max(0, Math.min(100, Number(w.percent) || 0))}%;background:\${w.color}"></div></div>
              <span class="limit-pct">\${esc(w.percent)}%</span>
              <span class="limit-reset">\${esc(w.resetText)}</span>
            </div>\`).join("")
        : '<div class="muted">Limits show while OpenCode is running</div>';
      document.getElementById("sessionlist").innerHTML = !vm.show.sessions ? "" : vm.sessions.length
        ? vm.sessions.map((s) => \`
            <div class="row" data-sid="\${esc(s.id)}" role="button" tabindex="0" title="\${esc(s.tooltip)}">
              <span class="dot" style="background:\${s.dot || "transparent"}"></span>
              <span class="row-title">\${esc(s.title)}</span>
              <span class="row-age">\${esc(s.age)}</span>
            </div>
            <div class="row-metrics" data-sid="\${esc(s.id)}">\${esc(s.metrics)}</div>\`).join("")
        : '<div class="empty">No sessions yet</div>';
      const box = document.getElementById("sections");
      box.innerHTML = (vm.sections || []).map((sec) => \`
        <details class="sec" data-id="\${esc(sec.id)}"\${openIds.has(sec.id) ? " open" : ""}>
          <summary>\${esc(sec.title)}</summary>
          \${sec.rows.map((r) => \`<div class="srow \${r.kind === "warning" ? "warning" : r.kind === "heading" ? "heading" : ""}" title="\${esc(r.tooltip)}"><span class="sl">\${esc(r.label)}</span><span class="sd">\${esc(r.description)}</span></div>\`).join("")}
        </details>\`).join("");
      if (box.querySelectorAll) {
        for (const d of box.querySelectorAll("details.sec")) {
          d.addEventListener("toggle", () => {
            const id = d.getAttribute("data-id");
            if (d.open) openIds.add(id); else openIds.delete(id);
            if (api && api.setState) api.setState({ open: Array.from(openIds) });
          });
        }
      }
      list.scrollTop = scroll;
      const card = vm.sessionCard;
      const barEl = document.getElementById("sessionbar");
      if (barEl) barEl.innerHTML = card
        ? \`
          <div class="card">
            <span class="dot" style="background:var(--vscode-charts-yellow)"></span>
            <span class="t">\${esc(card.title)}</span>
            <span class="s muted">\${[card.cost, card.tokens + " tok", card.elapsed].filter(Boolean).map(esc).join(" · ")}</span>
          </div>\`
        : "";
    }
    function esc(value) {
      return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    }
  </script>
</body>
</html>`;
}

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;

// The webview only sends an id; the working directory comes from our own session list,
// and an id that is not in that list (or has odd characters) opens nothing.
function resolveOpenSession(message, sessions) {
  if (!message || message.type !== "otu-open-session") return null;
  const id = message.id;
  if (typeof id !== "string" || !SESSION_ID_PATTERN.test(id)) return null;
  const session = (sessions ?? []).find((item) => item && item.id === id);
  if (!session) return null;
  const directory = typeof session.directory === "string" && session.directory.startsWith("/") ? session.directory : undefined;
  return { id, title: session.title || "session", cwd: directory };
}

function openSessionInTerminal(target) {
  const terminal = vscode.window.createTerminal({ name: `OpenCode: ${String(target.title).slice(0, 40)}`, cwd: target.cwd });
  terminal.show();
  terminal.sendText(`opencode --session ${target.id}`);
}

class DashboardWebviewProvider {
  constructor(service, viewId = WEBVIEW_ID) {
    this.service = service;
    this._view = undefined;
    this._webviewReady = false;
    this.disposable = vscode.window.registerWebviewViewProvider(viewId, this, {
      webviewOptions: { retainContextWhenHidden: true },
    });
    this.service.onDidChange(() => this.scheduleUpdate());
    this.configListener = vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(USAGE_VIEW_SECTION)) this.scheduleUpdate();
    });
  }

  dispose() {
    clearTimeout(this._updateTimer);
    this.configListener?.dispose();
    this.disposable?.dispose();
  }

  // The service emits several change events per refresh cycle (history, live
  // usage, limits). Trailing-debounce so the webview re-renders once per
  // burst, with the final state.
  scheduleUpdate() {
    if (!this._view) return;
    clearTimeout(this._updateTimer);
    this._updateTimer = setTimeout(() => {
      this._updateTimer = undefined;
      this.update();
    }, 100);
    this._updateTimer.unref?.();
  }

  resolveWebviewView(view) {
    this._view = view;
    this._webviewReady = false;
    view.webview.options = { enableScripts: true };
    // The inline script announces itself once loaded; until then every update
    // re-renders the whole document (with fresh initial data embedded).
    view.webview.onDidReceiveMessage((message) => {
      if (message && message.type === "otu-ready") {
        this._webviewReady = true;
        this.update();
        return;
      }
      const target = resolveOpenSession(message, this.service.getSnapshot().sessions);
      if (target) openSessionInTerminal(target);
    });
    this.update();
  }

  update() {
    const view = this._view;
    if (!view) return;
    const viewModel = buildViewModel(this.service.getSnapshot(), readUsageViewOptions());
    // The footer and its parts exist in the HTML only when enabled, so a change
    // in which parts are shown needs a full document rebuild.
    const layout = JSON.stringify([viewModel.footerVisible, viewModel.show.card, viewModel.show.limits]);
    if (this._layout !== undefined && layout !== this._layout) this._webviewReady = false;
    this._layout = layout;
    if (this._webviewReady) {
      // In-place DOM update keeps the session list's scroll position.
      void view.webview.postMessage({ type: "otu-update", viewModel });
    } else {
      const nonce = crypto.randomUUID().replace(/-/g, "");
      view.webview.html = renderHtml(viewModel, nonce);
    }
  }
}

module.exports = {
  resolveOpenSession,
  DashboardWebviewProvider,
  WEBVIEW_ID,
  buildViewModel,
  buildSections,
  renderHtml,
  formatShortAge,
  formatResetShort,
  mapLimitLabel,
};
