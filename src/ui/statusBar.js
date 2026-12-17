const vscode = require("vscode");
const { formatRelativeAge, formatCurrency, formatReset } = require("../lib/time");
const { selectProviderSummaries } = require("../lib/providerSummary");
const { getCatalogEntry } = require("../lib/providerCatalog");
const { getSourceLabel } = require("../lib/providerPolicies");

class StatusBarController {
  constructor(service) {
    this.service = service;
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.item.command = "opencodeTokenUsage.openDashboard";
    this.item.name = "Usage Monitor for OpenCode";
    this.service.onDidChange((snapshot) => this.render(snapshot));
  }

  show() {
    this.item.show();
    this.render(this.service.getSnapshot());
  }

  dispose() {
    this.item.dispose();
  }

  render(snapshot) {
    const liveProviders = snapshot.live.providers || [];
    const rollingFiveHourHistory = snapshot.rollingFiveHourHistory;
    const monthlyHistory = snapshot.monthlyHistory;
    const summaries = selectProviderSummaries(liveProviders, rollingFiveHourHistory, monthlyHistory);

    // Live OpenCode Go budget (rolling window) leads the status bar when the
    // local server reports it; the estimated DB charge then fills the gap.
    const goRolling = snapshot.usageLimits?.rolling ?? null;
    const goReset = goRolling?.resetsAt ? formatReset(goRolling.resetsAt) : "";

    const statusParts = summaries
      .filter((summary) => !(summary.provider === "opencode-go" && goRolling))
      .map((summary) => {
        const catalogEntry = getCatalogEntry(summary.provider);
        if (!catalogEntry) return null;

        const icon = catalogEntry.icon;
        if (summary.kind === "percent") {
          return `${icon} ${summary.value}%`;
        } else if (summary.kind === "charge") {
          return `${icon} ${formatCurrency(summary.value)}`;
        }
        return null;
      })
      .filter(Boolean);
    if (goRolling) statusParts.unshift(`◆ ${goRolling.percent}%`);

    if (statusParts.length > 0) {
      this.item.text = statusParts.join("  ");
    } else {
      this.item.text = "$(warning) OC usage unavailable";
    }

    const tooltipLines = [];
    if (goRolling) {
      tooltipLines.push(`OpenCode Go: ${goRolling.percent}% used${goReset ? ` (resets in ${goReset})` : ""}`);
    }
    tooltipLines.push(
      ...summaries
        .map((summary) => {
          const catalogEntry = getCatalogEntry(summary.provider);
          if (!catalogEntry) return null;

          const sourceLabel = getSourceLabel(summary.provider, summary.source, summary.resetText);
          if (summary.kind === "percent") {
            return `${catalogEntry.label}: ${summary.value}% (${sourceLabel})`;
          } else if (summary.kind === "charge") {
            return `${catalogEntry.label}: ${formatCurrency(summary.value)} (${sourceLabel})`;
          }
          return null;
        })
        .filter(Boolean),
    );

    tooltipLines.push(`Updated ${formatRelativeAge(snapshot.refreshedAt)} ago`);

    if (snapshot.diagnostics.length) {
      tooltipLines.push("", ...snapshot.diagnostics);
      this.item.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
    } else {
      this.item.backgroundColor = undefined;
    }

    this.item.tooltip = new vscode.MarkdownString(tooltipLines.join("  \n"));
  }
}

module.exports = {
  StatusBarController,
};
