import { homedir } from "node:os";
import { join, resolve, delimiter } from "node:path";
import { randomBytes } from "node:crypto";
import {
  accessSync,
  constants as C,
  existsSync,
  mkdirSync,
  readFileSync,
  copyFileSync,
  rmSync,
  lstatSync,
} from "node:fs";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { endpoint, readConfig, editConfig, atomic } from "./src/config.mjs";
import { login } from "./src/login.mjs";
import { claudeEnv } from "./src/claude.ts";
import { discover, readExtras } from "./src/models.ts";
import pkg from "./package.json" with { type: "json" };

const home = homedir();
const codexHome = resolve(process.env.CODEX_HOME || join(home, ".codex"));
const config = join(codexHome, "config.toml");
const root = join(codexHome, "duet");
const file = join(root, "state.json");
const script = join(root, "src", "server.ts");
const [command, ...args] = process.argv.slice(2);
const manual = args.includes("--manual");
const key = () => randomBytes(32).toString("hex");

function binary() {
  const paths = process.env.DUET_CLAUDE_BIN
    ? [process.env.DUET_CLAUDE_BIN]
    : [
        ...(process.env.PATH ?? "").split(delimiter),
        join(home, ".local/bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
      ]
        .filter(Boolean)
        .map((d) => join(d, process.platform === "win32" ? "claude.exe" : "claude"));
  for (const path of paths) {
    if (process.platform === "win32" && !path.toLowerCase().endsWith(".exe")) continue;
    try {
      accessSync(path, C.X_OK);
      if (lstatSync(path).isDirectory()) continue;
      return resolve(path);
    } catch {}
  }
  throw Error("Install the official Claude Code CLI, or set DUET_CLAUDE_BIN to its executable.");
}
function checkClaude(bin, cwd) {
  const run = (...argv) =>
    execFileSync(bin, argv, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 20000,
      cwd,
      env: claudeEnv(bin),
      windowsHide: true,
    });
  let help, status;
  try {
    help = run("--help");
    status = JSON.parse(run("auth", "status"));
  } catch {
    throw Error("Claude Code check failed. Run claude auth status and check the installation.");
  }
  for (const flag of [
    "--restricted",
    "--strict-mcp-config",
    "--json-schema",
    "--include-partial-messages",
    "--no-session-persistence",
    "--setting-sources",
  ]) {
    if (!help.includes(flag)) throw Error("Incompatible Claude Code build. Missing " + flag);
  }
  if (!status.loggedIn) throw Error("Sign in with the official Claude Code CLI first.");
  console.log("✓ Claude Code signed in");
}
async function availablePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  return port;
}
async function health(s) {
  try {
    const res = await fetch(endpoint(s) + "/health", {
      headers: { connection: "close" },
      signal: AbortSignal.timeout(1000),
      redirect: "error",
    });
    const info = await res.json();
    return info.service === "duet" ? info : null;
  } catch {
    return null;
  }
}
function startDetached() {
  const p = spawn(process.execPath, [script], {
    detached: true,
    windowsHide: true,
    stdio: "ignore",
    cwd: root,
  });
  p.unref();
}
async function start(s) {
  if (await health(s)) return;
  if (!s.manual) login(script, true);
  if (s.manual || process.platform === "win32") startDetached();
  for (let n = 0; n < 60; n++) {
    await delay(150);
    if ((await health(s))?.version === s.version) return;
  }
  throw Error("Duet did not start. Check Node, port availability and your user service manager.");
}
async function stop(s) {
  const info = await health(s);
  if (info?.active) throw Error("Finish your active Codex turns first.");
  if (!s.manual) login(script, false);
  if ((s.manual || process.platform === "win32") && info) {
    const response = await fetch(endpoint(s) + "/stop", {
      method: "POST",
      headers: { "x-duet-control": s.control, connection: "close" },
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw Error("Stop failed");
  }
  for (let n = 0; n < 40; n++) {
    if (!(await health(s))) return;
    await delay(150);
  }
  throw Error("Duet is still running.");
}
function backup(text) {
  atomic(join(root, "config-" + Date.now() + ".toml"), text);
}
function commit(before, after) {
  if (readConfig(config) !== before) throw Error("Config changed during setup. Run again.");
  if (before !== after) {
    backup(before);
    atomic(config, after);
  }
}

async function main() {
  if (
    !["models", "doctor", "install", "update", "uninstall", "start"].includes(command) ||
    args.some((a) => a !== "--manual")
  ) {
    console.log(
      "Usage: node duet.mjs install [--manual] | models | doctor | update | start | uninstall",
    );
    if (command && command !== "--help") process.exitCode = 1;
    return;
  }
  const old = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
  const before = readConfig(config);
  const modelFile = join(root, "models.json");
  if (command === "models") {
    const rows = await discover({ binary: old?.binary ?? binary(), cwd: old?.cwd ?? home });
    const extras = readExtras(modelFile);
    for (const row of rows)
      console.log(
        row.slug.padEnd(35),
        row.label.padEnd(23),
        (row.extra ? (extras.includes(row.slug) ? "enabled" : "optional") : "default").padEnd(10),
        row.efforts.join(" ") || "default effort",
      );
    for (const value of extras)
      if (!rows.some((row) => row.slug === value)) console.warn("Unavailable:", value);
    console.log("Configuration:", modelFile);
    return;
  }
  if (command === "doctor") {
    readExtras(modelFile);
    checkClaude(old?.binary ?? binary(), old?.cwd ?? home);
    if (!old) throw Error("Duet is not installed.");
    const info = await health(old);
    if (!info) throw Error("Duet is offline. Close Codex and run node duet.mjs update.");
    if (editConfig(before, endpoint(old)) !== before) throw Error("Duet endpoint is missing.");
    console.log(
      "✓ Duet " + info.version + " is listening on loopback. Codex configuration matches.",
    );
    if (info.version !== pkg.version)
      console.log("Run node duet.mjs update to apply this checkout.");
    return;
  }
  if (command !== "install" && !old) throw Error("Duet is not installed.");
  if (command === "start") {
    if (!old.manual) throw Error("For an automatic installation use node duet.mjs update.");
    await start(old);
    console.log("Duet is running.");
    return;
  }
  if (command === "uninstall") {
    const after = editConfig(before, endpoint(old), true);
    if ((await health(old))?.active) throw Error("Finish your active Codex turns first.");
    commit(before, after);
    await stop(old);
    rmSync(file);
    console.log("Duet disabled. Private backups remain under " + root + ". Restart Codex.");
    return;
  }
  if (old && command === "install") {
    if (editConfig(before, endpoint(old)) !== before || !(await health(old)))
      throw Error("Existing installation needs repair. Run node duet.mjs update.");
    console.log("Duet is already installed. Use update to apply a new checkout.");
    return;
  }
  const state = {
    version: pkg.version,
    binary: binary(),
    cwd: join(root, "empty"),
    port: old?.port ?? (await availablePort()),
    token: old?.token ?? key(),
    control: old?.control ?? key(),
    manual: old?.manual ?? manual,
  };
  const after = editConfig(before, endpoint(state));
  for (const dir of [codexHome, root, state.cwd, join(root, "src")]) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!lstatSync(dir).isDirectory()) throw Error("Use a regular directory for Duet.");
  }
  checkClaude(state.binary, state.cwd);
  if (!existsSync(modelFile))
    atomic(modelFile, JSON.stringify({ extraModels: [] }, null, 2) + "\n");
  readExtras(modelFile);
  const files = [
    "catalog",
    "effort",
    "partial",
    "claude",
    "request",
    "responses",
    "types",
    "router",
    "models",
    "server",
  ].map((n) => n + ".ts");
  const previous = new Map();
  if (old) {
    for (const name of files) {
      const dst = join(root, "src", name);
      if (existsSync(dst)) previous.set(dst, readFileSync(dst));
    }
    await stop(old);
  }
  try {
    for (const name of files)
      copyFileSync(join(import.meta.dirname, "src", name), join(root, "src", name));
    atomic(file, JSON.stringify(state));
    await start(state);
    commit(before, after);
  } catch (error) {
    await stop(state).catch(() => {});
    if (old) {
      for (const [dst, bytes] of previous) atomic(dst, bytes);
      atomic(file, JSON.stringify(old));
      await start(old);
    } else rmSync(file, { force: true });
    throw error;
  }
  console.log(
    "✓ Duet " + pkg.version + " ready. Restart Codex once. Run node duet.mjs doctor to verify.",
  );
}
main().catch((e) => {
  // Avoid echoing raw command output, TOML or URL secrets.
  console.error(
    "Duet:",
    e.cmd
      ? "User service setup failed. See docs/setup.md or try --manual."
      : String(e.message).replace(/[0-9a-f]{64}/g, "[redacted]"),
  );
  process.exitCode = 1;
});
