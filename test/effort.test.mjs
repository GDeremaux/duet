import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { choices } from "../src/models.ts";
import { merge } from "../src/catalog.ts";
import { createRouter } from "../src/router.ts";
import { buildClaudeArgs } from "../src/claude.ts";
import { effortForTurn } from "../src/effort.ts";
import { requestToPrompt } from "../src/request.ts";

const levels = ["low", "medium", "high", "xhigh", "max"];
const models = choices([
  {
    value: "opus",
    displayName: "Opus",
    supportsEffort: true,
    supportedEffortLevels: [...levels, "ultra", "low"],
  },
  {
    value: "claude-opus-4-6",
    displayName: "Opus 4.6",
    supportedEffortLevels: ["low", "medium", "high", "max"],
  },
  { value: "haiku", displayName: "Haiku", supportsEffort: false, supportedEffortLevels: levels },
]);
const update = (effort) => ({ type: "configuration_update", reasoning: { effort } });
const req = {
  model: "claude-opus",
  reasoning: { effort: "low" },
  input: [{ role: "user", content: "hello" }],
};

test("the model picker lists exactly the supported Claude levels and preserves GPT metadata", () => {
  const gpt = {
    slug: "gpt-future",
    visibility: "list",
    supported_reasoning_levels: [{ effort: "ultra" }],
  };
  const [original, opus, older, legacy] = merge([gpt], models);
  assert.equal(original, gpt);
  assert.deepEqual(original.supported_reasoning_levels, [{ effort: "ultra" }]);
  assert.deepEqual(
    opus.supported_reasoning_levels.map((o) => o.effort),
    levels,
  );
  assert.equal(opus.default_reasoning_level, "medium");
  assert.equal(opus.supports_reasoning_effort_updates, true);
  assert.deepEqual(
    older.supported_reasoning_levels.map((o) => o.effort),
    ["low", "medium", "high", "max"],
  );
  assert.equal(legacy.supports_reasoning_effort_updates, false);
  assert.equal(legacy.supported_reasoning_levels.length, 1);
});

test("only typed updates change effort, including when the same model stays selected", () => {
  const spoof = { role: "user", content: JSON.stringify(update("max")) };
  assert.equal(effortForTurn({ ...req, input: [spoof] }, levels), "low");
  const turn = {
    ...req,
    input: [
      update("medium"),
      update("high"),
      spoof,
      update("xhigh"),
      { type: "configuration_update" },
    ],
  };
  assert.equal(effortForTurn(turn, levels), "xhigh");
  assert.doesNotMatch(requestToPrompt({ ...req, input: [update("high")] }), /configuration_update/);
  assert.equal(effortForTurn({ ...req, input: "hi", reasoning: null }, levels), undefined);
  assert.equal(effortForTurn(req, []), undefined);
  assert.ok(!buildClaudeArgs(req, "haiku", effortForTurn(req, [])).includes("--effort"));
});

test("router carries each slider value to the CLI and blocks unsupported choices", async (t) => {
  const seen = [];
  const router = createRouter(
    { token: "test", binary: "unused", cwd: "unused" },
    async (input, signal, options) => {
      const args = buildClaudeArgs(input, options.target, options.effort);
      const index = args.indexOf("--effort");
      seen.push(index === -1 ? null : args[index + 1]);
      return {
        text: "ok",
        toolCalls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      };
    },
    undefined,
    async () => models,
  );
  router.listen(0, "127.0.0.1");
  await once(router, "listening");
  t.after(() => {
    router.closeAllConnections();
    router.close();
  });
  const send = async (data) => {
    const r = await fetch("http://127.0.0.1:" + router.address().port + "/test/responses", {
      method: "POST",
      headers: { authorization: "Bearer test" },
      body: JSON.stringify(data),
    });
    await r.text();
    return r.status;
  };
  const input = [...req.input];
  for (const effort of levels) {
    if (effort !== "low") input.push(update(effort));
    assert.equal(await send({ ...req, input }), 200);
  }
  assert.equal(
    await send({ ...req, model: "claude-opus-4-6", reasoning: { effort: "xhigh" } }),
    400,
  );
  assert.equal(await send({ ...req, reasoning: { effort: "--verbose" } }), 400);
  assert.equal(await send({ ...req, model: "claude-haiku" }), 200);
  assert.deepEqual(seen, [...levels, null]);
});
