// Exercise a real app-server without user credentials or a billable model call.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import { aliases, merge } from "../src/catalog.ts";
import { editConfig } from "../src/config.mjs";

const model = {
  slug: "gpt-fixture",
  display_name: "Fixture",
  description: "Offline catalog test",
  default_reasoning_level: "medium",
  supported_reasoning_levels: [{ effort: "medium", description: "default" }],
  shell_type: "unified_exec",
  visibility: "list",
  supported_in_api: true,
  priority: 1,
  support_verbosity: false,
  supports_reasoning_summaries: false,
  default_reasoning_summary: "none",
  context_window: 200000,
  additional_speed_tiers: [],
  input_modalities: ["text", "image"],
  availability_nux: null,
  upgrade: null,
  base_instructions: "Test fixture",
  truncation_policy: { mode: "tokens", limit: 10000 },
  experimental_supported_tools: [],
};
const dir = mkdtempSync(join(tmpdir(), "duet-contract-"));
const catalog = join(dir, "catalog.json");
const levels = ["low", "medium", "high", "xhigh", "max"];
const picker = Array.from(aliases, ([slug, label]) => ({ slug, label, efforts: levels }));
writeFileSync(catalog, JSON.stringify({ models: merge([model], picker) }));
const config = editConfig("", "http://127.0.0.1:1/fixture");
writeFileSync(
  join(dir, "config.toml"),
  config + "model_catalog_json = " + JSON.stringify(catalog) + "\n",
);
const child = spawn(process.argv[2] || "codex", ["app-server", "--strict-config"], {
  cwd: dir,
  env: { PATH: process.env.PATH, HOME: dir, CODEX_HOME: dir, SystemRoot: process.env.SystemRoot },
  stdio: ["pipe", "pipe", "inherit"],
});
const ended = once(child, "exit");
const timeout = setTimeout(() => child.kill(), 20000);
const lines = createInterface({ input: child.stdout });
function send(id, method, params) {
  child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
}
try {
  send(1, "initialize", { clientInfo: { name: "duet_test", title: "Duet", version: "0.1.0" } });
  let received = false;
  for await (const line of lines) {
    const msg = JSON.parse(line);
    assert.ok(!msg.error, msg.error?.message);
    if (msg.id === 1) send(2, "model/list", { includeHidden: false, limit: 100 });
    if (msg.id === 2) {
      const found = msg.result.data.map((m) => m.model);
      for (const name of [model.slug, ...aliases.keys()])
        assert.ok(found.includes(name), "Missing " + name);
      for (const row of msg.result.data.filter((m) => aliases.has(m.model))) {
        assert.deepEqual(
          row.supportedReasoningEfforts.map((option) => option.reasoningEffort),
          levels,
        );
        assert.equal(row.defaultReasoningEffort, "medium");
      }
      console.log("Codex accepted", found, levels);
      received = true;
      break;
    }
  }
  assert.ok(received, "No catalog returned");
} finally {
  clearTimeout(timeout);
  child.kill();
  await ended;
  rmSync(dir, { recursive: true, force: true });
}
