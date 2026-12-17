// Pure row builders shared by the classic tree view and the webview sections.
// Each builder returns [{ label, description, tooltip, kind }]; no vscode import.
const { formatCurrency, formatNumber, formatRelativeAge } = require("./time");
const { WINDOW_OPTIONS } = require("../constants");
const { selectBillingProviderSummaries } = require("./providerSummary");
const { getCatalogEntry } = require("./providerCatalog");
const { getSourceLabel } = require("./providerPolicies");

function row(label, description, tooltip, kind = "info") {
  return {
    label,
    description,
    tooltip: tooltip || `${label}${description ? ` - ${description}` : ""}`,
    kind,
  };
}

function providerLabel(id) {
  const entry = getCatalogEntry(id);
  return entry ? entry.label : id;
}

function buildBillingRows(snapshot) {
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
      return [row("No charges", "$0.00 — free models this period", "Usage recorded, but every provider billed $0.00 (free models)")];
    }
    return [row("Billing unavailable", "No live provider data")];
  }

  return summaries.map((summary) => {
    const label = providerLabel(summary.provider);
    if (summary.kind === "percent") {
      return row(label, `${summary.value}% used`, `Live rate-limit window: ${summary.value}% used`);
    } else if (summary.kind === "charge") {
      const sourceLabel = getSourceLabel(summary.provider, summary.source);
      return row(label, `${formatCurrency(summary.value)} (${sourceLabel})`, `${sourceLabel}: ${formatCurrency(summary.value)}`);
    }
    return row(label, "Unavailable");
  });
}

function buildMonthlyBillingRows(snapshot) {
  const monthlyHistory = snapshot.monthlyHistory;
  if (!monthlyHistory) {
    return [row("Monthly billing unavailable", "Check database path")];
  }

  const items = [
    row("Window", monthlyHistory.window?.label || "Last 30 days"),
    row("Estimated billing", formatCurrency(monthlyHistory.totalCost), "Estimated from OpenCode local history"),
  ];
  for (const provider of monthlyHistory.providers) {
    items.push(
      row(providerLabel(provider.provider), formatCurrency(provider.totalCost), `${formatNumber(provider.totalTokens)} tok (excl. cache reads) · estimated from OpenCode local history`),
    );
  }
  return items;
}

function buildMonthlyTokenRows(snapshot) {
  const monthlyHistory = snapshot.monthlyHistory;
  if (!monthlyHistory) {
    return [row("Monthly tokens unavailable", "Check database path")];
  }

  const items = [
    row("Window", monthlyHistory.window?.label || "Last 30 days"),
    row("Total tokens (incl. cache reads)", formatNumber(monthlyHistory.totalTokensIncludingCache)),
    row("Fresh tokens (excl. cache reads)", formatNumber(monthlyHistory.totalTokens)),
    row("Cache-read tokens", formatNumber(monthlyHistory.totalCacheReadTokens)),
    row("Messages", formatNumber(monthlyHistory.totalMessages),
      "Assistant messages with recorded token usage; messages that errored before token accounting are not counted"),
  ];
  for (const provider of monthlyHistory.providers) {
    items.push(
      row(providerLabel(provider.provider), `${formatNumber(provider.totalTokens)} tok (excl. cache reads)`, `${formatNumber(provider.inputTokens)} in · ${formatNumber(provider.outputTokens)} out · ${formatNumber(provider.reasoningTokens)} reasoning`),
    );
  }
  return items;
}

function buildHistoryRows(snapshot) {
  if (!snapshot.history) {
    return [row("History unavailable", "Check database path")];
  }

  const history = snapshot.history;
  const items = [
    row("Window", WINDOW_OPTIONS[snapshot.historyWindow]?.label || snapshot.historyWindow),
    row("Total tokens (incl. cache reads)", formatNumber(history.totalTokensIncludingCache),
      "All tokens that flowed through the model: input + output + reasoning + cache writes + cache reads"),
    row("Fresh tokens (excl. cache reads)", formatNumber(history.totalTokens),
      "What the 'Total' line used to show: input + output + reasoning + cache writes. Cache reads are the cheap re-sends of conversation context"),
    row("Cache-read tokens", formatNumber(history.totalCacheReadTokens),
      "Cached context re-reads, billed far cheaper than fresh tokens"),
    row("Messages", formatNumber(history.totalMessages),
      "Assistant messages with recorded token usage; messages that errored before token accounting are not counted"),
    row("Estimated billing", formatCurrency(history.totalCost), "Estimated from OpenCode local history"),
    row("Freshness", `${formatRelativeAge(snapshot.refreshedAt)} ago`, "Local history refresh age"),
  ];
  for (const provider of history.providers) {
    items.push(row(provider.provider, `${formatNumber(provider.totalTokens)} tok (excl. cache reads)`, `${formatNumber(provider.messageCount)} messages · cache reads ${formatNumber(provider.cacheReadTokens)}`));
  }
  return items;
}

function buildEstimatedSevenHourRows(snapshot) {
  if (!snapshot.estimatedSevenHour) {
    return [row("Estimated", "History unavailable")];
  }
  return [
    row("Estimated", `${formatNumber(snapshot.estimatedSevenHour.totalTokens)} tok (excl. cache reads)`, "Estimated from OpenCode local history, cache reads excluded"),
    ...snapshot.estimatedSevenHour.providers.map((provider) =>
      row(provider.provider, `${formatNumber(provider.totalTokens)} tok (excl. cache reads)`, "Estimated from OpenCode local history, cache reads excluded"),
    ),
  ];
}

function buildDiagnosticsRows(snapshot) {
  const items = [row("Last updated", `${formatRelativeAge(snapshot.refreshedAt)} ago`, "freshness-label")];
  if (!snapshot.diagnostics.length) {
    items.push(row("Healthy", "No current diagnostics"));
    return items;
  }
  return items.concat(snapshot.diagnostics.map((message) => row(message, "warning", undefined, "warning")));
}

module.exports = {
  buildBillingRows,
  buildMonthlyBillingRows,
  buildMonthlyTokenRows,
  buildHistoryRows,
  buildEstimatedSevenHourRows,
  buildDiagnosticsRows,
};
