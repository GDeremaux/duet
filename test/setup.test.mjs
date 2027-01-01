import test from "node:test";
import assert from "node:assert/strict";
import { editConfig } from "../src/config.mjs";
import { loginSpec } from "../src/login.mjs";
const url = "http://127.0.0.1:1234/example";
test("install is idempotent and rollback preserves TOML including later edits", () => {
  const original = '# hi\r\nmodel = "gpt-next"\r\n[custom]\r\nx = 42\r\n';
  const active = editConfig(original, url);
  assert.equal(editConfig(active, url), active);
  assert.equal(editConfig(active + "y = 23\r\n", url, true), original + "y = 23\r\n");
  assert.equal(
    editConfig(active.replace("gpt-next", "claude-fable"), url, true),
    "# hi\r\n[custom]\r\nx = 42\r\n",
  );
});
test("preserves unrelated providers and rejects invalid TOML", () => {
  for (const bad of [
    'openai_base_url = "other"',
    'model_provider="custom"',
    'model_catalog_json="a"',
    "[broken",
  ])
    assert.throws(() => editConfig(bad, url));
  assert.throws(() => editConfig('openai_base_url="other"', url, true));
});
test("login entries quote paths across operating systems", () => {
  const make = (platform) =>
    loginSpec(platform, "Home", "Program Files/node", "A & B/server.ts").body;
  assert.match(make("darwin"), /A &amp; B/);
  assert.match(make("win32"), /"A & B\/server.ts"/);
  assert.match(make("linux"), /"Program Files\/node"/);
  assert.throws(() => loginSpec("linux", "Home", "bin\nOops", "entry"));
});
