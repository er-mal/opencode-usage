const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const extensionSource = fs.readFileSync(path.join(root, "src", "extension.js"), "utf8");

test("every webview view in package.json has a provider in extension.js", () => {
  const webviewIds = Object.values(manifest.contributes.views)
    .flat()
    .filter((view) => view.type === "webview")
    .map((view) => view.id);
  assert.ok(webviewIds.length >= 4, `expected at least 4 webview views, got ${webviewIds.length}`);
  for (const id of webviewIds) {
    const registered = id === "opencodeTokenUsage.usagePanel"
      ? extensionSource.includes("new DashboardWebviewProvider(service)")
      : extensionSource.includes(`new DashboardWebviewProvider(service, "${id}")`);
    assert.ok(registered, `no provider registered for ${id}`);
  }
});

test("Codex placement is off by default, Claude Code placement on", () => {
  const props = manifest.contributes.configuration.properties;
  assert.strictEqual(props["opencodeTokenUsage.showInCodexSidebar"].default, false);
  assert.strictEqual(props["opencodeTokenUsage.showInClaudeSidebar"].default, true);
});
