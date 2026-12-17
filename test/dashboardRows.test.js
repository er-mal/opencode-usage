const test = require("node:test");
const assert = require("node:assert");
const rows = require("../src/lib/dashboardRows");
const { fakeSnapshot } = require("./helpers/treeHarness");

const find = (list, label) => list.find((r) => r.label === label);

test("billing rows", () => {
  const r = rows.buildBillingRows(fakeSnapshot());
  assert.deepStrictEqual(r.map((x) => x.label), ["Go", "Claude", "Codex"]);
  assert.strictEqual(find(r, "Codex").description, "33% used");
  assert.match(find(r, "Go").description, /^\$0\.20 \(/);
  assert.ok(r.every((x) => x.kind === "info" && x.tooltip));
});

test("monthly billing rows", () => {
  const r = rows.buildMonthlyBillingRows(fakeSnapshot());
  assert.strictEqual(find(r, "Estimated billing").description, "$12.50");
  assert.match(find(r, "Go").tooltip, /\(excl\. cache reads\)/);
  assert.strictEqual(rows.buildMonthlyBillingRows({ monthlyHistory: null })[0].label, "Monthly billing unavailable");
});

test("monthly token and history rows tag cache reads", () => {
  for (const r of [rows.buildMonthlyTokenRows(fakeSnapshot()), rows.buildHistoryRows(fakeSnapshot())]) {
    assert.ok(find(r, "Cache-read tokens"));
    assert.ok(find(r, "Fresh tokens (excl. cache reads)"));
    assert.ok(find(r, "Total tokens (incl. cache reads)"));
    assert.ok(r.some((x) => /\(excl\. cache reads\)$/.test(x.description)));
  }
  const h = rows.buildHistoryRows(fakeSnapshot());
  assert.strictEqual(find(h, "Window").description, "Last 24 hours");
  assert.strictEqual(find(h, "Messages").description, "310");
});

test("estimated 7h rows", () => {
  const r = rows.buildEstimatedSevenHourRows(fakeSnapshot());
  assert.strictEqual(r[0].description, "400,000 tok (excl. cache reads)");
  assert.strictEqual(rows.buildEstimatedSevenHourRows({})[0].description, "History unavailable");
});

test("diagnostics rows mark warnings", () => {
  const r = rows.buildDiagnosticsRows(fakeSnapshot());
  assert.strictEqual(r[0].label, "Last updated");
  assert.deepStrictEqual(r.slice(1).map((x) => x.kind), ["warning", "warning"]);
  const ok = rows.buildDiagnosticsRows({ ...fakeSnapshot(), diagnostics: [] });
  assert.strictEqual(find(ok, "Healthy").kind, "info");
});
