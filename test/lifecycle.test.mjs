import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, cpSync } from "node:fs";
import { endpoint } from "../src/config.mjs";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

test("standalone service starts outside the repo and stops on a private request", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "duet test "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync("src", join(dir, "src"), { recursive: true });
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const settings = {
    cwd: dir,
    binary: "unused",
    token: randomBytes(32).toString("hex"),
    control: randomBytes(32).toString("hex"),
    version: "test",
    port: socket.address().port,
  };
  socket.close();
  writeFileSync(join(dir, "state.json"), JSON.stringify(settings));
  const proc = spawn(process.execPath, [join(dir, "src", "server.ts")], {
    cwd: dir,
    stdio: "inherit",
  });
  const exited = once(proc, "exit");
  t.after(() => {
    if (proc.exitCode === null) proc.kill();
  });
  const url = endpoint(settings);
  let response;
  for (let i = 0; i < 60 && !response; i++) {
    await delay(100);
    response = await fetch(url + "/health").catch(() => undefined);
  }
  assert.equal((await response.json()).version, "test");
  assert.equal((await fetch(url + "/stop", { method: "POST" })).status, 403);
  assert.equal(
    (
      await fetch(url + "/stop", {
        method: "POST",
        headers: { "x-duet-control": settings.control },
      })
    ).status,
    200,
  );
  assert.equal((await exited)[0], 0);
});
test(
  "installer updates a running service and preserves user edits",
  { skip: process.platform === "win32" },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), "duet home "));
    const binary = join(dir, "claude");
    writeFileSync(
      binary,
      `#!/bin/sh
case "$1" in
--help) echo '--restricted --strict-mcp-config --json-schema --include-partial-messages --no-session-persistence --setting-sources' ;;
auth) echo '{"loggedIn":true}' ;;
*) exit 42 ;;
esac
`,
      { mode: 0o700 },
    );
    const run = (...args) =>
      execFileSync(process.execPath, ["duet.mjs", ...args], {
        env: { ...process.env, CODEX_HOME: dir, DUET_CLAUDE_BIN: binary },
        timeout: 30000,
      });
    const config = join(dir, "config.toml");
    const state = join(dir, "duet", "state.json");
    t.after(() => {
      if (existsSync(state)) run("uninstall");
      rmSync(dir, { recursive: true, force: true });
    });
    const initial = 'model = "gpt-next"\n';
    writeFileSync(config, initial);
    run("install", "--manual");
    const installed = readFileSync(config, "utf8");
    run("install", "--manual");
    run("doctor");
    const modelFile = join(dir, "duet", "models.json");
    writeFileSync(modelFile, '{"extraModels":["claude-opus-5-5"]}');
    run("update");
    assert.deepEqual(JSON.parse(readFileSync(modelFile, "utf8")).extraModels, ["claude-opus-5-5"]);
    assert.equal(readFileSync(config, "utf8"), installed);
    writeFileSync(config, installed + "# my custom note\n");
    run("uninstall");
    assert.equal(readFileSync(config, "utf8"), initial + "# my custom note\n");
    assert.ok(!existsSync(state));
  },
);
