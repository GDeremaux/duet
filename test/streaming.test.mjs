import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { buildClaudeArgs } from "../src/claude.ts";
import { partialText } from "../src/partial.ts";
import { createResponseStream, responseObject } from "../src/responses.ts";
import { createRouter } from "../src/router.ts";
import { fallback } from "../src/models.ts";

const request = { model: "claude-opus", input: "test", stream: true };
const output = {
  text: "A🦉B",
  toolCalls: [],
  usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
};
const begin = {
  type: "content_block_start",
  index: 1,
  content_block: { type: "tool_use", name: "StructuredOutput" },
};
const fragment = (partial_json, index = 1) => ({
  type: "content_block_delta",
  index,
  delta: { type: "input_json_delta", partial_json },
});
const events = (body) =>
  body
    .split("\n")
    .filter((line) => line.startsWith("data: {"))
    .map((line) => JSON.parse(line.slice(6)));

test("request partial CLI events only on streaming turns", () => {
  assert.ok(buildClaudeArgs(request).includes("--include-partial-messages"));
  assert.ok(!buildClaudeArgs({ ...request, stream: false }).includes("--include-partial-messages"));
});

test("extracts only visible structured text even across split escapes and surrogate pairs", () => {
  const pieces = [];
  const feed = partialText((s) => pieces.push(s));
  feed({ ...begin, content_block: { type: "tool_use", name: "Other" } });
  feed(fragment('{"text":"IGNORE"}'));
  feed(begin);
  feed(fragment('{"text":"IGNORE"}', 9));
  feed({
    type: "content_block_delta",
    index: 1,
    delta: { type: "thinking_delta", thinking: "IGNORE" },
  });
  const text = 'Été\n\\foo\t"hi" 🦉 你好 👋';
  const raw = JSON.stringify({
    tool_calls: [{ name: "shell", arguments: '{"text":"IGNORE"}', text: "IGNORE" }],
    text,
  }).replace("🦉", "\\ud83e\\udd89");
  for (const c of raw.split("")) feed(fragment(c));
  assert.equal(pieces.join(""), text);
  assert.ok(pieces.every((s) => s.isWellFormed()));
  assert.ok(pieces.length > 5);
  feed({ type: "content_block_stop", index: 1 });
  feed(begin);
  feed(fragment(raw));
  assert.equal(pieces.join(""), text);
});

test("streams a single message with stable IDs, then emits validated tools", () => {
  const frames = [];
  const stream = createResponseStream(request, (s) => frames.push(s));
  stream.push("A");
  stream.push("🦉");
  const result = responseObject(request, {
    ...output,
    toolCalls: [{ name: "pwd", arguments: "{}" }],
  });
  stream.finish(result);
  const records = events(frames.join(""));
  assert.deepEqual(
    records.map((x) => x.sequence_number),
    records.map((_, i) => i),
  );
  assert.equal(records[0].response.id, records.at(-1).response.id);
  const deltas = records.filter((x) => x.type === "response.output_text.delta");
  assert.deepEqual(
    deltas.map((x) => x.delta),
    ["A", "🦉", "B"],
  );
  const last = records.at(-1);
  assert.equal(last.type, "response.completed");
  assert.equal(last.response.output[0].content[0].text, output.text);
  assert.ok(deltas.every((d) => d.item_id === last.response.output[0].id));
  assert.equal(last.response.output[1].type, "function_call");
  assert.equal(records.filter((x) => x.type === "response.output_text.done").length, 1);
  assert.equal(frames.at(-1), "data: [DONE]\n\n");
});

test("tool-only replies do not create an empty assistant message", () => {
  const frames = [];
  createResponseStream(request, (s) => frames.push(s)).finish(
    responseObject(request, {
      ...output,
      text: "",
      toolCalls: [{ name: "shell", arguments: "{}" }],
    }),
  );
  const records = events(frames.join(""));
  assert.equal(records[1].item.type, "function_call");
  assert.equal(records[1].output_index, 0);
  assert.ok(!records.some((x) => x.type.startsWith("response.output_text")));
});

test("refuses to append a rewritten result to a partial reply", () => {
  const frames = [];
  const stream = createResponseStream(request, (s) => frames.push(s));
  stream.push("Old");
  assert.throws(() => stream.finish(responseObject(request, output)), /revised/);
  assert.ok(!frames.join("").includes("response.completed"));
});

async function listen(t, infer) {
  const router = createRouter(
    { token: "test", binary: "unused", cwd: "unused" },
    infer,
    undefined,
    async () => fallback,
  );
  router.listen(0, "127.0.0.1");
  await once(router, "listening");
  t.after(() => {
    router.closeAllConnections();
    router.close();
  });
  return (stream = true) =>
    fetch("http://127.0.0.1:" + router.address().port + "/test/responses", {
      method: "POST",
      headers: { authorization: "Bearer fixture" },
      body: JSON.stringify({ ...request, stream }),
      signal: AbortSignal.timeout(6000),
    });
}

test("HTTP client receives text before the model is allowed to finish", async (t) => {
  const gate = Promise.withResolvers();
  const send = await listen(t, async (_, signal, settings, push) => {
    push("A");
    await gate.promise;
    push("🦉B");
    return output;
  });
  try {
    const res = await send();
    assert.match(res.headers.get("content-type"), /text\/event-stream/);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let body = "";
    while (!body.includes("response.output_text.delta")) {
      const data = await reader.read();
      assert.ok(!data.done);
      body += data.value;
    }
    assert.equal(events(body).at(-1).delta, "A");
    assert.ok(!body.includes("response.completed"));
    gate.resolve();
    for (;;) {
      const data = await reader.read();
      if (data.done) break;
      body += data.value;
    }
    assert.equal(
      events(body)
        .filter((e) => e.type === "response.output_text.delta")
        .map((e) => e.delta)
        .join(""),
      output.text,
    );
    assert.equal(events(body).at(-1).type, "response.completed");
  } finally {
    gate.resolve();
  }
});

test("non-streaming requests still receive one JSON response", async (t) => {
  const send = await listen(t, async (_, signal, settings, push) => {
    assert.equal(push, undefined);
    return output;
  });
  const res = await send(false);
  assert.equal((await res.json()).output[0].content[0].text, output.text);
});

test("errors after visible text do not complete or leak raw CLI errors", async (t) => {
  const send = await listen(t, async (_, signal, settings, push) => {
    push("A");
    throw Error("DO_NOT_LEAK");
  });
  const body = await (await send()).text();
  assert.ok(!body.includes("DO_NOT_LEAK"));
  assert.ok(!body.includes("response.completed"));
  assert.equal(events(body).at(-1).type, "error");
});
