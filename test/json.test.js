const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { readJson, writeJson } = require("../src/lib/json");

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "ocu-json-"));

test("writeJson replaces the file and keeps its permissions", async () => {
  const file = path.join(tempDir(), "auth.json");
  fs.writeFileSync(file, "{}", { mode: 0o640 });
  fs.chmodSync(file, 0o640);
  await writeJson(file, { a: 1 });
  assert.deepStrictEqual(await readJson(file), { a: 1 });
  assert.strictEqual(fs.statSync(file).mode & 0o777, 0o640);
});

test("writeJson creates new files private", async () => {
  const file = path.join(tempDir(), "new.json");
  await writeJson(file, { b: 2 });
  assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
});

test("a failed write leaves the original file intact and no temp file", async () => {
  const dir = tempDir();
  const file = path.join(dir, "auth.json");
  fs.writeFileSync(file, JSON.stringify({ original: true }));
  const failingFs = { ...fsp, rename: async () => { throw new Error("disk full"); } };
  await assert.rejects(writeJson(file, { replaced: true }, failingFs), /disk full/);
  assert.deepStrictEqual(await readJson(file), { original: true });
  assert.deepStrictEqual(fs.readdirSync(dir), ["auth.json"]);
});

test("readJson returns null for missing or malformed files", async () => {
  const dir = tempDir();
  assert.strictEqual(await readJson(path.join(dir, "missing.json")), null);
  fs.writeFileSync(path.join(dir, "bad.json"), "{not json");
  assert.strictEqual(await readJson(path.join(dir, "bad.json")), null);
});

test("shared cache: a failed write leaves no temp file behind", async () => {
  const { getAnthropicSharedPaths, writeSharedCache } = require("../src/lib/sharedCache");
  const dir = tempDir();
  const shared = getAnthropicSharedPaths(path.join(dir, "auth.json"));
  const failingFs = { ...fsp, rename: async () => { throw new Error("busy"); } };
  await assert.rejects(writeSharedCache(shared, { a: 1 }, { fs: failingFs }), /busy/);
  assert.deepStrictEqual(fs.readdirSync(dir), []);
});
