const fs = require("node:fs");
const path = require("node:path");
const Module = require("module");

const NOW = Date.now();
const H = 3_600_000;

// Realistic snapshot shape (see src/lib/dashboardService.js).
function fakeSnapshot() {
  const provider = (id, tokens, cost) => ({
    provider: id, totalTokens: tokens, inputTokens: Math.round(tokens * 0.6), outputTokens: Math.round(tokens * 0.3),
    reasoningTokens: Math.round(tokens * 0.1), cacheReadTokens: tokens * 5, messageCount: 42, totalCost: cost,
  });
  return {
    historyWindow: "24h",
    refreshedAt: NOW - 150_000,
    history: {
      totalTokens: 1_200_000, totalTokensIncludingCache: 7_400_000, totalCacheReadTokens: 6_200_000,
      totalMessages: 310, totalCost: 1.25, providers: [provider("opencode-go", 900_000, 0.75), provider("anthropic", 300_000, 0.5)],
    },
    monthlyHistory: {
      window: { label: "Last 30 days" }, totalCost: 12.5, totalTokens: 20_000_000, totalTokensIncludingCache: 120_000_000,
      totalCacheReadTokens: 100_000_000, totalMessages: 5000,
      providers: [provider("opencode-go", 15_000_000, 8), provider("anthropic", 5_000_000, 4.5)],
    },
    rollingFiveHourHistory: { providers: [provider("opencode-go", 100_000, 0.2), provider("anthropic", 50_000, 0.1)] },
    estimatedSevenHour: { totalTokens: 400_000, providers: [provider("opencode-go", 400_000, 0.3)] },
    showEstimated7h: true,
    live: { providers: [{ provider: "openai", label: "Codex", windows: [{ id: "codex-5h", label: "5h", percentUsed: 33, resetText: "2h 1m" }] }], diagnostics: [] },
    diagnostics: ["Anthropic usage API returned 429", "Codex <b>token</b> expired"],
    usageLimits: null,
    sessions: [],
  };
}

function loadTreeModule(sourceFile, repoRoot) {
  const filename = path.join(repoRoot, "src/ui/__tree_under_test.js");
  const vscodeStub = {
    TreeItem: class { constructor(label, state) { this.label = label; this.collapsibleState = state; } },
    ThemeIcon: class { constructor(id, color) { this.id = id; this.color = color; } },
    ThemeColor: class { constructor(id) { this.id = id; } },
    TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
    EventEmitter: class { constructor() { this.event = () => {}; } fire() {} },
    Disposable: class {},
    window: {},
  };
  const origLoad = Module._load;
  Module._load = (request, ...rest) => (request === "vscode" ? vscodeStub : origLoad(request, ...rest));
  try {
    const m = new Module(filename, null);
    m.filename = filename;
    m.paths = Module._nodeModulePaths(path.dirname(filename));
    m._compile(fs.readFileSync(sourceFile, "utf8"), filename);
    return m.exports;
  } finally {
    Module._load = origLoad;
  }
}

function dumpTree(sourceFile, repoRoot) {
  const { DashboardTreeProvider } = loadTreeModule(sourceFile, repoRoot);
  const snapshot = fakeSnapshot();
  const service = { getSnapshot: () => snapshot, onDidChange() {}, refreshing: false };
  const provider = new DashboardTreeProvider(service);
  const out = {};
  const simplify = (items) => items.map((i) => [i.label, i.description ?? null, typeof i.tooltip === "string" ? i.tooltip : null]);
  for (const section of provider.getChildren()) {
    if (!section.contextValue || !/-card$/.test(section.contextValue)) continue;
    if (!/^(billing|monthly-billing|monthly-tokens|history|seven-hour|diagnostics)-card$/.test(section.contextValue)) continue;
    out[section.contextValue] = simplify(provider.getChildren(section));
  }
  return out;
}

module.exports = { dumpTree, fakeSnapshot, NOW };
