const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { dumpTree } = require("./helpers/treeHarness");

// Captured by running the same harness against src/ui/treeProvider.js at d3d07a0
// (before the dashboardRows extraction). [label, description, tooltip].
const BEFORE = {
  "billing-card": [
    [
      "Go",
      "$0.20 (estimated)",
      "estimated: $0.20"
    ],
    [
      "Claude",
      "$0.10 (estimated)",
      "estimated: $0.10"
    ],
    [
      "Codex",
      "33% used",
      "Live rate-limit window: 33% used"
    ]
  ],
  "monthly-billing-card": [
    [
      "Window",
      "Last 30 days",
      "Window - Last 30 days"
    ],
    [
      "Estimated billing",
      "$12.50",
      "Estimated from OpenCode local history"
    ],
    [
      "Go",
      "$8.00",
      "15,000,000 tok (excl. cache reads) · estimated from OpenCode local history"
    ],
    [
      "Claude",
      "$4.50",
      "5,000,000 tok (excl. cache reads) · estimated from OpenCode local history"
    ]
  ],
  "monthly-tokens-card": [
    [
      "Window",
      "Last 30 days",
      "Window - Last 30 days"
    ],
    [
      "Total tokens (incl. cache reads)",
      "120,000,000",
      "Total tokens (incl. cache reads) - 120,000,000"
    ],
    [
      "Fresh tokens (excl. cache reads)",
      "20,000,000",
      "Fresh tokens (excl. cache reads) - 20,000,000"
    ],
    [
      "Cache-read tokens",
      "100,000,000",
      "Cache-read tokens - 100,000,000"
    ],
    [
      "Messages",
      "5,000",
      "Assistant messages with recorded token usage; messages that errored before token accounting are not counted"
    ],
    [
      "Go",
      "15,000,000 tok (excl. cache reads)",
      "9,000,000 in · 4,500,000 out · 1,500,000 reasoning"
    ],
    [
      "Claude",
      "5,000,000 tok (excl. cache reads)",
      "3,000,000 in · 1,500,000 out · 500,000 reasoning"
    ]
  ],
  "history-card": [
    [
      "Window",
      "Last 24 hours",
      "Window - Last 24 hours"
    ],
    [
      "Total tokens (incl. cache reads)",
      "7,400,000",
      "All tokens that flowed through the model: input + output + reasoning + cache writes + cache reads"
    ],
    [
      "Fresh tokens (excl. cache reads)",
      "1,200,000",
      "What the 'Total' line used to show: input + output + reasoning + cache writes. Cache reads are the cheap re-sends of conversation context"
    ],
    [
      "Cache-read tokens",
      "6,200,000",
      "Cached context re-reads, billed far cheaper than fresh tokens"
    ],
    [
      "Messages",
      "310",
      "Assistant messages with recorded token usage; messages that errored before token accounting are not counted"
    ],
    [
      "Estimated billing",
      "$1.25",
      "Estimated from OpenCode local history"
    ],
    [
      "Freshness",
      "2m ago",
      "Local history refresh age"
    ],
    [
      "opencode-go",
      "900,000 tok (excl. cache reads)",
      "42 messages · cache reads 4,500,000"
    ],
    [
      "anthropic",
      "300,000 tok (excl. cache reads)",
      "42 messages · cache reads 1,500,000"
    ]
  ],
  "seven-hour-card": [
    [
      "Estimated",
      "400,000 tok (excl. cache reads)",
      "Estimated from OpenCode local history, cache reads excluded"
    ],
    [
      "opencode-go",
      "400,000 tok (excl. cache reads)",
      "Estimated from OpenCode local history, cache reads excluded"
    ]
  ],
  "diagnostics-card": [
    [
      "Last updated",
      "2m ago",
      "freshness-label"
    ],
    [
      "Anthropic usage API returned 429",
      "warning",
      "Anthropic usage API returned 429 - warning"
    ],
    [
      "Codex <b>token</b> expired",
      "warning",
      "Codex <b>token</b> expired - warning"
    ]
  ]
};

test("tree children identical to pre-refactor output", () => {
  const after = dumpTree(path.join(__dirname, "../src/ui/treeProvider.js"), path.join(__dirname, ".."));
  assert.deepStrictEqual(after, BEFORE);
});
