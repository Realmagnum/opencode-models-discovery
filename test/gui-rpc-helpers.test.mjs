import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

function loadCjs(relPath) {
  const code = fs.readFileSync(path.resolve(relPath), "utf8");
  const mod = { exports: {} };
  vm.runInNewContext(code, { module: mod, exports: mod.exports });
  return mod.exports;
}

const helpers = loadCjs("gui/rpc-helpers.js");

test("unwrapRpcResponse handles output and data.output envelopes", () => {
  assert.deepEqual(helpers.unwrapRpcResponse({ ok: true, status: 200, json: { output: { a: 1 } } }), { a: 1 });
  assert.deepEqual(helpers.unwrapRpcResponse({ ok: true, status: 200, json: { data: { output: { b: 2 } } } }), { b: 2 });
  assert.throws(() => helpers.unwrapRpcResponse({ ok: false, status: 500, error: "boom" }), /boom/);
});

test("buildModelRows filters by provider and search query", () => {
  const data = {
    providers: [
      { id: "p1", models: [{ id: "m1", name: "Alpha", defaultValues: { limit: { context: 8192, output: 2048 } } }] },
      { id: "p2", models: [{ id: "m2", name: "Beta", override: { patch: { name: "Beta-2" } } }] },
    ],
  };
  assert.equal(helpers.buildModelRows(data, "all", "").length, 2);
  assert.equal(helpers.buildModelRows(data, "p1", "").length, 1);
  assert.equal(helpers.buildModelRows(data, "all", "beta")[0].name, "Beta-2");
});

test("gui/plugin.toml and locales satisfy Psychoscript contract", () => {
  const toml = fs.readFileSync(path.resolve("gui/plugin.toml"), "utf8");
  assert.match(toml, /contract\s*=\s*"1\.22"/);
  assert.match(toml, /capabilities\s*=\s*\["server-rpc"\]/);

  const en = JSON.parse(fs.readFileSync(path.resolve("gui/locales/en.json"), "utf8"));
  const ru = JSON.parse(fs.readFileSync(path.resolve("gui/locales/ru.json"), "utf8"));
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ru).sort());

  for (const file of ["gui/init.js", "gui/rpc-helpers.js"]) {
    const src = fs.readFileSync(path.resolve(file), "utf8");
    assert.ok(Buffer.byteLength(src, "utf8") < 2 * 1024 * 1024);
    assert.doesNotMatch(src, /@opencode\/plugin\/gui|MutationObserver|document\.|export default|import\s+/);
  }
});
