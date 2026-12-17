const vscode = require("vscode");
const { formatCompact, formatCurrency, formatNumber, formatRelativeAge, formatReset } = require("../lib/time");
const { WINDOW_OPTIONS } = require("../constants");
const { selectBillingProviderSummaries } = require("../lib/providerSummary");
const { getCatalogEntry } = require("../lib/providerCatalog");
const { getSourceLabel } = require("../lib/providerPolicies");

class DashboardTreeProvider {
  constructor(service) {
    this.service = service;
    this._onDidChangeTreeData = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._onDidChangeTreeData.event;
    this.service.onDidChange(() => this.refresh());
  }

  refresh() {
    this._onDidChangeTreeData.fire(undefined);
  }

  getTreeItem(element) {
    return element;
  }

  getChildren(element) {
    const snapshot = this.service.getSnapshot();
    if (!element) {
      return [
        // Show "Loading…" only before the first successful load; the periodic
        // timer refresh re-polls silently over already-displayed data.
        ...(this.service.refreshing && snapshot.refreshedAt === 0 ? [buildSection("Loading…", "loading-card")] : []),
        buildSection("Usage Limits", "usage-limits-card", limitSectionIcon(snapshot)),
        // Sessions render as top-level rows (like the Claude Code panel);
        // a collapsible header gets stuck collapsed by VS Code's tree state.
        ...buildSessionRows(snapshot),
        buildSection("Live Rate Limits", "rate-limit-card", new vscode.ThemeIcon("pulse")),
        buildSection("Live Billing", "billing-card", new vscode.ThemeIcon("credit-card")),
        buildSection("Monthly Billing", "monthly-billing-card", new vscode.ThemeIcon("calendar")),
        buildSection("Monthly Tokens", "monthly-tokens-card", new vscode.ThemeIcon("symbol-number")),
        buildSection("Local History", "history-card", new vscode.ThemeIcon("history")),
        ...(snapshot.showEstimated7h ? [buildSection("Estimated 7h", "seven-hour-card", new vscode.ThemeIcon("graph"))] : []),
        buildSection("Diagnostics", "diagnostics-card", new vscode.ThemeIcon("info")),
        // Session stats pinned at the end, like the Claude Code panel's
        // bottom block (cost, elapsed, tokens, lines changed).
        buildSection("Session", "current-session-card", new vscode.ThemeIcon("comment")),
      ];
    }

    switch (element.contextValue) {
      case "usage-limits-card":
        return buildUsageLimitChildren(snapshot);
      case "current-session-card":
        return buildCurrentSessionChildren(snapshot);
      case "rate-limit-card":
        return buildRateLimitChildren(snapshot);
      case "billing-card":
        return buildBillingChildren(snapshot);
      case "monthly-billing-card":
        return buildMonthlyBillingChildren(snapshot);
      case "monthly-tokens-card":
        return buildMonthlyTokenChildren(snapshot);
      case "history-card":
        return buildHistoryChildren(snapshot);
      case "seven-hour-card":
        return buildEstimatedSevenHourChildren(snapshot);
      case "diagnostics-card":
        return buildDiagnosticsChildren(snapshot);
      default:
        return [];
    }
  }
}

function buildSection(label, contextValue, icon) {
  const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.Expanded);
  item.contextValue = contextValue;
  if (icon) item.iconPath = icon;
  return item;
}

function buildLeaf(label, description, tooltip, icon) {
  const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
  item.description = description;
  item.tooltip = tooltip || `${label}${description ? ` - ${description}` : ""}`;
  if (icon) item.iconPath = icon;
  return item;
}

// Theme palette (charts.* colors adapt to light/dark themes automatically).
const dot = (color) => new vscode.ThemeIcon("circle-filled", new vscode.ThemeColor(color));

// Traffic-light coloring for usage windows: green plenty, yellow warming up,
// red nearly exhausted.
function usageDotColor(percent) {
  const p = Number(percent) || 0;
  if (p >= 80) return "charts.red";
  if (p >= 50) return "charts.yellow";
  return "charts.green";
}

// Session recency dots: the newest session is "current" (yellow, like the
// Claude panel's highlighted row); others get a dot while still fresh today.
function sessionDotColor(session, isCurrent) {
  if (isCurrent) return "charts.yellow";
  const age = Date.now() - session.timeUpdated;
  if (age < 60 * 60 * 1000) return "charts.green";
  if (age < 24 * 60 * 60 * 1000) return "charts.blue";
  return null;
}

// Unicode block bar, matching the usage-bars style of the Claude Code panel.
function renderBar(percent, segments = 10) {
  const filled = Math.max(0, Math.min(segments, Math.round(((Number(percent) || 0) / 100) * segments)));
  return "▰".repeat(filled) + "▱".repeat(segments - filled);
}

// OpenCode Go-budget windows (rolling / weekly / monthly) from the local
// server's /api/experimental/usage/limits — rendered Claude-panel style.
function buildUsageLimitChildren(snapshot) {
  const limits = snapshot.usageLimits;
  if (!limits) {
    return [buildLeaf("No limits yet", "Limits show while OpenCode is running")];
  }

  const items = [];
  const windows = [
    ["Rolling 5h", limits.rolling],
    ["Weekly", limits.weekly],
    ["Monthly", limits.monthly],
  ];
  for (const [label, window] of windows) {
    if (!window) continue;
    const reset = window.resetsAt ? ` (resets in ${formatReset(window.resetsAt)})` : "";
    items.push(
      buildLeaf(
        `  ${label}`,
        `${renderBar(window.percent)} ${window.percent}%${reset}`,
        `${label}: ${window.percent}% used${reset}${limits.workspace ? ` · workspace ${limits.workspace}` : ""}`,
        dot(usageDotColor(window.percent)),
      ),
    );
  }
  if (limits.limited) {
    items.push(buildLeaf("⚠ Limit reached", "Budget exhausted until reset", undefined, dot("charts.red")));
  }
  return items.length ? items : [buildLeaf("No usage-limit data", "OpenCode returned no windows")];
}

// Section icon colored by the worst current budget pressure.
function limitSectionIcon(snapshot) {
  const windows = [snapshot.usageLimits?.rolling, snapshot.usageLimits?.weekly, snapshot.usageLimits?.monthly].filter(Boolean);
  const worst = windows.length ? Math.max(...windows.map((w) => w.percent)) : 0;
  return new vscode.ThemeIcon("gauge", new vscode.ThemeColor(worst > 0 ? usageDotColor(worst) : "charts.foreground"));
}

function buildSessionRows(snapshot) {
  const sessions = snapshot.sessions;
  if (!sessions) {
    return [buildLeaf("Sessions unavailable", "Check database path")];
  }
  if (!sessions.length) {
    return [buildLeaf("No sessions", "OpenCode hasn't recorded any yet")];
  }

  return sessions.map((session, index) => {
    const age = session.timeUpdated ? formatRelativeAge(session.timeUpdated) : "unknown";
    const metrics = [`${formatCompact(session.totalTokens)} tok`];
    if (session.cacheReadTokens > 0) metrics.push(`cache ${formatCompact(session.cacheReadTokens)}`);
    if (session.cost > 0) metrics.push(formatCurrency(session.cost));

    const item = buildLeaf(
      session.title || "Untitled session",
      `${age} · ${metrics.join(" · ")}`,
      [
        session.title || "Untitled session",
        session.directory || "",
        `${formatNumber(session.totalTokens)} tokens (cache read ${formatNumber(session.cacheReadTokens)})`,
        `${formatCurrency(session.cost)} · updated ${age} ago`,
      ]
        .filter(Boolean)
        .join("\n"),
      dot(sessionDotColor(session, index === 0)),
    );
    return item;
  });
}

// Bottom "Session" block, mirroring the Claude Code panel: cost, elapsed,
// tokens and changed lines for the most recently active session.
function buildCurrentSessionChildren(snapshot) {
  const current = snapshot.sessions?.[0];
  if (!current) {
    return [buildLeaf("No active session", "OpenCode hasn't recorded any yet")];
  }

  const items = [
    buildLeaf(current.title || "Untitled session", "current session", undefined, dot("charts.yellow")),
    buildLeaf("Estimated cost", formatCurrency(current.cost), "Estimated from OpenCode local history"),
    buildLeaf("Total tokens", formatNumber(current.totalTokens), `including ${formatNumber(current.cacheReadTokens)} cache reads`),
    buildLeaf("Cache reads", formatNumber(current.cacheReadTokens), "Cached context re-reads, billed far cheaper than fresh tokens"),
  ];
  if (current.timeCreated) {
    items.push(buildLeaf("Elapsed time", formatRelativeAge(current.timeCreated), "Since the session started"));
  }
  if (current.summaryAdditions > 0 || current.summaryDeletions > 0) {
    items.push(buildLeaf("Lines changed", `${current.summaryAdditions} added, ${current.summaryDeletions} removed`));
  }
  if (current.timeUpdated) {
    items.push(buildLeaf("Last activity", `${formatRelativeAge(current.timeUpdated)} ago`));
  }
  return items;
}

function buildRateLimitChildren(snapshot) {
  if (!snapshot.live.providers.length) {
    return [buildLeaf("No live rate-limit data", "Refresh to retry")];
  }

  const items = [];
  for (const provider of snapshot.live.providers) {
    if (!provider.windows?.length) continue;
    items.push(buildLeaf(provider.label, provider.limitReached ? "limit reached" : `${provider.windows.length} windows`));
    for (const window of provider.windows) {
      items.push(
        buildLeaf(
          `  ${window.label}`,
          `${renderBar(window.percentUsed)} ${window.percentUsed}% (in ${window.resetText})`,
          `${window.label}: ${window.percentUsed}% used (reset in ${window.resetText})`,
          dot(usageDotColor(window.percentUsed)),
        ),
      );
    }
  }

  return items.length ? items : [buildLeaf("No live rate-limit data", "Provider returned no windows")];
}

function buildBillingChildren(snapshot) {
  const liveProviders = snapshot.live?.providers || [];
  const rollingFiveHourHistory = snapshot.rollingFiveHourHistory || null;
  const monthlyHistory = snapshot.monthlyHistory || null;
  const summaries = selectBillingProviderSummaries(liveProviders, rollingFiveHourHistory, monthlyHistory);

  if (!summaries.length) {
    // All-zero charges are not "unavailable" — say what actually happened.
    const historyProviders = [
      ...(monthlyHistory?.providers ?? []),
      ...(rollingFiveHourHistory?.providers ?? []),
    ];
    if (historyProviders.length && historyProviders.every((p) => !(Number(p.totalCost) > 0))) {
      return [buildLeaf("No charges", "$0.00 — free models this period", "Usage recorded, but every provider billed $0.00 (free models)")];
    }
    return [buildLeaf("Billing unavailable", "No live provider data")];
  }

  return summaries.map((summary) => {
    const catalogEntry = getCatalogEntry(summary.provider);
    const label = catalogEntry ? catalogEntry.label : summary.provider;

    if (summary.kind === "percent") {
      return buildLeaf(label, `${summary.value}% used`, `Live rate-limit window: ${summary.value}% used`);
    } else if (summary.kind === "charge") {
      const sourceLabel = getSourceLabel(summary.provider, summary.source);
      return buildLeaf(label, `${formatCurrency(summary.value)} (${sourceLabel})`, `${sourceLabel}: ${formatCurrency(summary.value)}`);
    }
    return buildLeaf(label, "Unavailable");
  });
}

function buildMonthlyBillingChildren(snapshot) {
  const monthlyHistory = snapshot.monthlyHistory;
  if (!monthlyHistory) {
    return [buildLeaf("Monthly billing unavailable", "Check database path")];
  }

  const items = [
    buildLeaf("Window", monthlyHistory.window?.label || "Last 30 days"),
    buildLeaf("Estimated billing", formatCurrency(monthlyHistory.totalCost), "Estimated from OpenCode local history"),
  ];

  for (const provider of monthlyHistory.providers) {
    const catalogEntry = getCatalogEntry(provider.provider);
    const label = catalogEntry ? catalogEntry.label : provider.provider;
    items.push(
      buildLeaf(label, formatCurrency(provider.totalCost), `${formatNumber(provider.totalTokens)} tok (excl. cache reads) · estimated from OpenCode local history`),
    );
  }

  return items;
}

function buildMonthlyTokenChildren(snapshot) {
  const monthlyHistory = snapshot.monthlyHistory;
  if (!monthlyHistory) {
    return [buildLeaf("Monthly tokens unavailable", "Check database path")];
  }

  const items = [
    buildLeaf("Window", monthlyHistory.window?.label || "Last 30 days"),
    buildLeaf("Total tokens (incl. cache reads)", formatNumber(monthlyHistory.totalTokensIncludingCache)),
    buildLeaf("Fresh tokens (excl. cache reads)", formatNumber(monthlyHistory.totalTokens)),
    buildLeaf("Cache-read tokens", formatNumber(monthlyHistory.totalCacheReadTokens)),
    buildLeaf("Messages", formatNumber(monthlyHistory.totalMessages),
      "Assistant messages with recorded token usage; messages that errored before token accounting are not counted"),
  ];

  for (const provider of monthlyHistory.providers) {
    const catalogEntry = getCatalogEntry(provider.provider);
    const label = catalogEntry ? catalogEntry.label : provider.provider;
    items.push(
      buildLeaf(label, `${formatNumber(provider.totalTokens)} tok (excl. cache reads)`, `${formatNumber(provider.inputTokens)} in · ${formatNumber(provider.outputTokens)} out · ${formatNumber(provider.reasoningTokens)} reasoning`),
    );
  }

  return items;
}

function buildHistoryChildren(snapshot) {
  if (!snapshot.history) {
    return [buildLeaf("History unavailable", "Check database path")];
  }

  const history = snapshot.history;
  const items = [
    buildLeaf("Window", WINDOW_OPTIONS[snapshot.historyWindow]?.label || snapshot.historyWindow),
    buildLeaf("Total tokens (incl. cache reads)", formatNumber(history.totalTokensIncludingCache),
      "All tokens that flowed through the model: input + output + reasoning + cache writes + cache reads"),
    buildLeaf("Fresh tokens (excl. cache reads)", formatNumber(history.totalTokens),
      "What the 'Total' line used to show: input + output + reasoning + cache writes. Cache reads are the cheap re-sends of conversation context"),
    buildLeaf("Cache-read tokens", formatNumber(history.totalCacheReadTokens),
      "Cached context re-reads, billed far cheaper than fresh tokens"),
    buildLeaf("Messages", formatNumber(history.totalMessages),
      "Assistant messages with recorded token usage; messages that errored before token accounting are not counted"),
    buildLeaf("Estimated billing", formatCurrency(history.totalCost), "Estimated from OpenCode local history"),
    buildLeaf("Freshness", `${formatRelativeAge(snapshot.refreshedAt)} ago`, "Local history refresh age"),
  ];

  for (const provider of history.providers) {
    items.push(buildLeaf(provider.provider, `${formatNumber(provider.totalTokens)} tok (excl. cache reads)`, `${formatNumber(provider.messageCount)} messages · cache reads ${formatNumber(provider.cacheReadTokens)}`));
  }
  return items;
}

function buildEstimatedSevenHourChildren(snapshot) {
  if (!snapshot.estimatedSevenHour) {
    return [buildLeaf("Estimated", "History unavailable")];
  }

  return [
    buildLeaf("Estimated", `${formatNumber(snapshot.estimatedSevenHour.totalTokens)} tok (excl. cache reads)`, "Estimated from OpenCode local history, cache reads excluded"),
    ...snapshot.estimatedSevenHour.providers.map((provider) =>
      buildLeaf(provider.provider, `${formatNumber(provider.totalTokens)} tok (excl. cache reads)`, "Estimated from OpenCode local history, cache reads excluded"),
    ),
  ];
}

function buildDiagnosticsChildren(snapshot) {
  const items = [];
  items.push(buildLeaf("Last updated", `${formatRelativeAge(snapshot.refreshedAt)} ago`, "freshness-label"));

  if (!snapshot.diagnostics.length) {
    items.push(buildLeaf("Healthy", "No current diagnostics"));
    return items;
  }

  return items.concat(snapshot.diagnostics.map((message) => buildLeaf(message, "warning")));
}

module.exports = {
  DashboardTreeProvider,
  buildMonthlyBillingChildren,
  buildMonthlyTokenChildren,
  buildEstimatedSevenHourChildren,
  buildBillingChildren,
};
