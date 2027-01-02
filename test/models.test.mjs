import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, writeFileSync, rmSync, utimesSync } from "node:fs";
import { choices, chooseModels, modelSource, readExtras } from "../src/models.ts";
import { merge } from "../src/catalog.ts";
import { buildClaudeArgs } from "../src/claude.ts";
import { createRouter } from "../src/router.ts";
import { once } from "node:events";

const entries = [
  { value: "default", displayName: "Default", resolvedModel: "claude-opus-5-6" },
  { value: "opus", displayName: "Opus 5.6", resolvedModel: "claude-opus-5-6" },
  { value: "fable", displayName: "Fable 5.2", resolvedModel: "claude-fable-5-2" },
  { value: "claude-opus-5-5", displayName: "Opus 5.5", overflow: true },
  { value: "--bad", displayName: "bad" },
];
test("primary models follow CLI labels and keep stable alias targets", () => {
  const picked = chooseModels(choices(entries), []);
  const models = merge(
    [{ slug: "gpt-future", visibility: "list" }],
    new Map(picked.map((m) => [m.slug, m.label])),
  );
  assert.deepEqual(
    models.slice(1).map((m) => [m.slug, m.display_name]),
    [
      ["claude-opus", "Claude Opus 5.6"],
      ["claude-fable", "Claude Fable 5.2"],
    ],
  );
  assert.equal(picked[0].target, "opus");
  assert.deepEqual(
    chooseModels(choices(entries), ["claude-opus-5-5", "claude-unknown-1"]).map((m) => m.target),
    ["opus", "fable", "claude-opus-5-5"],
  );
});
test("discovery coalesces, rereads preferences, and refreshes on binary change", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "duet test "));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const binary = join(cwd, "fake"),
    modelsFile = join(cwd, "models.json");
  writeFileSync(binary, "");
  let calls = 0;
  const read = modelSource({ binary, cwd, modelsFile }, async () => {
    calls++;
    return choices(
      entries.map((m) => ({
        ...m,
        displayName: m.displayName.replace("5.6", calls > 1 ? "5.7" : "5.6"),
      })),
    );
  });
  await Promise.all([read(), read()]);
  assert.equal(calls, 1);
  writeFileSync(modelsFile, '{"extraModels":["claude-opus-5-5"]}');
  assert.equal((await read()).length, 3);
  utimesSync(binary, 1000, 1000);
  assert.equal((await read())[0].label, "Opus 5.7");
  assert.equal(calls, 2);
  writeFileSync(modelsFile, '{"extraModels":["--unexpected"]}');
  assert.throws(() => readExtras(modelsFile));
  assert.equal((await read()).length, 2);
});
test("only enabled model IDs reach the Claude process", async (t) => {
  let extras = [];
  const server = createRouter(
    { token: "local", cwd: "unused", binary: "unused" },
    async (data, _signal, options) => {
      const args = buildClaudeArgs(data, options.target);
      assert.equal(args[args.indexOf("--model") + 1], "claude-opus-5-5");
      return {
        text: "ok",
        toolCalls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      };
    },
    undefined,
    async () => chooseModels(choices(entries), extras),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const send = () =>
    fetch("http://127.0.0.1:" + server.address().port + "/local/responses", {
      method: "POST",
      headers: { authorization: "Bearer test" },
      body: JSON.stringify({ model: "claude-opus-5-5", input: "test" }),
    });
  assert.equal((await send()).status, 400);
  extras = ["claude-opus-5-5"];
  assert.equal((await send()).status, 200);
});
test("an incompatible CLI falls back to safe aliases and never invents a version", async () => {
  const get = modelSource(
    { binary: "unused", cwd: "unused", modelsFile: "missing.json" },
    async () => {
      throw Error("CLI changed");
    },
  );
  assert.deepEqual(
    (await get()).map((m) => m.label),
    ["Opus", "Fable", "Sonnet", "Haiku"],
  );
});
