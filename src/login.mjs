import { mkdirSync, existsSync, readFileSync, rmSync, realpathSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
import { atomic } from "./config.mjs";

const id = "io.github.gderemaux.duet";
const xml = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const quote = (s) =>
  '"' +
  s
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("%", "%%")
    .replaceAll("$", () => "$$") +
  '"';
export function loginSpec(platform, home, node, script) {
  if ([home, node, script].some((s) => /[\r\n]/.test(s))) throw Error("Unsupported path");
  if (platform === "darwin")
    return {
      file: join(home, "Library/LaunchAgents", id + ".plist"),
      body: `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${id}</string>
<key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(script)}</string></array>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
</dict></plist>`,
    };
  if (platform === "linux")
    return {
      file: join(
        process.env.XDG_CONFIG_HOME || join(home, ".config"),
        "systemd/user",
        id + ".service",
      ),
      body: `[Unit]
Description=Duet for Codex
[Service]
Type=simple
ExecStart=${quote(node)} ${quote(script)}
Restart=on-failure
RestartSec=5
[Install]
WantedBy=default.target
`,
    };
  if (platform === "win32")
    return {
      file: join(
        process.env.APPDATA || join(home, "AppData/Roaming"),
        "Microsoft/Windows/Start Menu/Programs/Startup",
        id + ".cmd",
      ),
      body:
        '@echo off\r\nstart "" /min "' +
        node.replaceAll("%", "%%") +
        '" "' +
        script.replaceAll("%", "%%") +
        '"\r\n',
    };
  throw Error("Use --manual on this platform.");
}
export function login(script, enable) {
  // Prefer a stable symlink over a versioned Homebrew Cellar path.
  const node =
    ["/opt/homebrew/bin/node", "/usr/local/bin/node"].find(
      (p) => process.platform === "darwin" && existsSync(p) && realpathSync(p) === process.execPath,
    ) ?? process.execPath;
  const { file, body } = loginSpec(process.platform, homedir(), node, script);
  const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: "pipe", timeout: 15000 });
  if (
    existsSync(file) &&
    !readFileSync(file, "utf8").includes(
      process.platform === "darwin"
        ? xml(script)
        : process.platform === "linux"
          ? quote(script)
          : script.replaceAll("%", "%%"),
    )
  )
    throw Error("Unexpected startup entry");
  if (enable) {
    mkdirSync(dirname(file), { recursive: true });
    atomic(file, body);
  }
  if (process.platform === "darwin") {
    const domain = "gui/" + process.getuid();
    if (enable) run("launchctl", "bootstrap", domain, file);
    else
      try {
        run("launchctl", "bootout", domain + "/" + id);
      } catch {
        // Bootout can also fail if the entry was already unloaded.
        let loaded = false;
        try {
          run("launchctl", "print", domain + "/" + id);
          loaded = true;
        } catch {}
        if (loaded) throw Error("Unable to unload Duet");
      }
  }
  if (process.platform === "linux") {
    if (enable) run("systemctl", "--user", "daemon-reload");
    try {
      run("systemctl", "--user", enable ? "enable" : "disable", "--now", id + ".service");
    } catch (error) {
      if (enable) rmSync(file, { force: true });
      throw error;
    }
  }
  if (!enable) rmSync(file, { force: true });
}
