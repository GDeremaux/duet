import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { zstdCompressSync, gzipSync } from "node:zlib";
import { createRouter } from "../src/router.ts";
import { aliases, merge } from "../src/catalog.ts";
import { buildClaudeArgs, claudeEnv, resolveModel } from "../src/claude.ts";
import {
  continuationRequest,
  outputSchema,
  prepareClaudePrompt,
  toolDescriptors,
} from "../src/request.ts";
import { responseObject, createResponseStream } from "../src/responses.ts";

const model = "claude-opus";
const tools = [
  { type: "custom", name: "exec" },
  { type: "namespace", name: "browser", tools: [{ type: "function", name: "inspect" }] },
  { type: "computer" },
  { type: "tool_search" },
];
const request = { model, input: "Hello", tools, stream: true };
const output = {
  text: "OK",
  toolCalls: [],
  usage: { inputTokens: 3, outputTokens: 1, totalTokens: 4 },
};

test("catalog follows new OpenAI models, keeps metadata and never duplicates entries", () => {
  const base = {
    slug: "gpt-future",
    visibility: "list",
    nested: true,
    model_messages: { secret: "private" },
  };
  const result = merge([base]);
  assert.equal(result.length, 5);
  assert.equal(result[0], base);
  assert.equal(result[1].model_messages, null);
  assert.deepEqual(merge(result), result);
  assert.deepEqual(merge([]), []);
  assert.equal(resolveModel("claude-fable"), "fable");
  assert.throws(() => resolveModel("claude-invented"));
});

test("Claude has no native tools, provider keys or MCP servers", () => {
  const args = buildClaudeArgs(request);
  assert.ok(args.includes("--restricted") && args.includes("--strict-mcp-config"));
  assert.ok(args.includes("--tools"));
  assert.equal(args[args.indexOf("--tools") + 1], "");
  assert.ok(!args.includes("--dangerously-skip-permissions"));
  const env = claudeEnv("claude");
  for (const key of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"])
    assert.ok(!(key in env));
});

test("inline screenshots stay in memory, remote image URLs never get fetched", () => {
  const { prompt } = prepareClaudePrompt({
    ...request,
    input: [
      { type: "computer_call_output", output: { image_url: "data:image/png;base64,QQ==" } },
      {
        role: "user",
        content: [{ type: "input_image", image_url: "https://example.invalid/private" }],
      },
    ],
  });
  assert.equal(prompt.length, 2);
  assert.equal(prompt[1].source.data, "QQ==");
  assert.ok(!prompt[0].text.includes("example.invalid"));
});

test("tool round trip supports custom input, namespaces, computer and discovery", async () => {
  const names = toolDescriptors(tools).map((t) => t.proxyName);
  assert.deepEqual(names, [
    "exec",
    "browser.inspect",
    "__codex_computer_use",
    "__codex_tool_search",
  ]);
  assert.deepEqual(outputSchema(tools).properties.tool_calls.items.properties.name.enum, names);
  const result = responseObject(request, {
    ...output,
    toolCalls: names.map((name, i) => ({
      name,
      callId: "c" + i,
      arguments: ["text(1)", "{}", '{"type":"click","x":1,"y":1}', '{"query":"foo"}'][i],
    })),
  });
  const [, custom, fn, computer, search] = result.output;
  assert.equal(custom.input, "text(1)");
  assert.equal(fn.namespace, "browser");
  assert.equal(fn.name, "inspect");
  assert.equal(computer.action.type, "click");
  assert.equal(search.arguments.query, "foo");
  let text = "";
  createResponseStream(request, (frame) => {
    text += frame;
  }).finish(result);
  assert.match(text, /response\.completed/);
  assert.ok(text.endsWith("data: [DONE]\n\n"));
  const next = { type: "function_call_output", call_id: "c1", output: "Done" };
  assert.deepEqual(continuationRequest({ ...request, input: [fn, next] }, new Set(["c1"])).input, [
    next,
  ]);
});

async function local(t, infer, relay) {
  const settings = { token: "a".repeat(64), version: "test", binary: "unused", cwd: "unused" };
  const server = createRouter(settings, infer, relay);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return "http://127.0.0.1:" + server.address().port + "/" + settings.token;
}
const headers = { authorization: "Bearer fixture" };
test("rejects web origins, wrong paths, unauthenticated requests and unsupported models", async (t) => {
  const url = await local(
    t,
    () => assert.fail(),
    () => assert.fail(),
  );
  assert.equal((await fetch(url + "/health")).status, 200);
  assert.equal(
    (await fetch(url + "/health", { headers: { origin: "https://example.com" } })).status,
    403,
  );
  assert.equal((await fetch(url + "x/models", { headers })).status, 403);
  assert.equal((await fetch(url + "/models")).status, 403);
  assert.equal(
    (await fetch(url + "/responses", { method: "POST", headers, body: '{"model":"claude-new"}' }))
      .status,
    400,
  );
});
test("real HTTP round trips keep credentials out of Claude and preserve OpenAI payloads", async (t) => {
  let calls = 0;
  const url = await local(
    t,
    async (data, _signal, options) => {
      assert.ok(aliases.has(data.model));
      assert.ok(!JSON.stringify([data, options]).includes("Bearer fixture"));
      calls++;
      return output;
    },
    (_req, res, path, body) => {
      assert.equal(path, "/responses");
      res.end(body);
    },
  );
  for (const [encoding, encode] of [
    ["identity", (v) => v],
    ["gzip", gzipSync],
    ["zstd", zstdCompressSync],
  ]) {
    const send = (data) =>
      fetch(url + "/responses", {
        method: "POST",
        headers: { ...headers, "content-encoding": encoding },
        body: encode(Buffer.from(JSON.stringify(data))),
      });
    assert.match(await (await send(request)).text(), /response\.completed/);
    const gpt = { model: "gpt-future", input: "Hello" };
    assert.deepEqual(
      Buffer.from(await (await send(gpt)).arrayBuffer()),
      encode(Buffer.from(JSON.stringify(gpt))),
    );
  }
  assert.equal(calls, 3);
});
