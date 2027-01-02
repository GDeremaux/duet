import { supportedEfforts, type Effort } from "./effort.ts";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { aliases } from "./catalog.ts";
import { claudeEnv, type Runtime } from "./claude.ts";

export type Choice = {
  slug: string;
  label: string;
  target: string;
  extra: boolean;
  efforts: Effort[];
};
type Row = {
  value?: string;
  displayName?: string;
  resolvedModel?: string;
  overflow?: boolean;
  supportsEffort?: boolean;
  supportedEffortLevels?: unknown;
};
export const fallback: Choice[] = Array.from(aliases, ([slug, label]) => ({
  slug,
  label,
  target: slug.slice(7),
  extra: false,
  efforts: [],
}));
const versioned = /^claude-[a-z][a-z0-9-]*-\d+(?:-\d+)*$/;

// Claude Code reports primary entries, a duplicate "default" row and optional overflow IDs.
// Stable aliases remain the request targets even when their display labels change.
export function choices(rows: Row[]): Choice[] {
  const result = new Map<string, Choice>();
  for (const row of rows) {
    const value = row?.value;
    if (typeof value !== "string" || value === "default") continue;
    const isId = versioned.test(value);
    if (!isId && !/^[a-z][a-z0-9]{1,30}$/.test(value)) continue;
    if (
      !isId &&
      !aliases.has("claude-" + value) &&
      !row.resolvedModel?.startsWith("claude-" + value + "-")
    )
      continue;
    const slug = isId ? value : "claude-" + value;
    const label = row.displayName?.replace(/^Claude\s+/i, "").trim();
    if (!label || label.length > 70 || /[\r\n]/.test(label)) continue;
    result.set(slug, {
      slug,
      label,
      target: value,
      efforts: supportedEfforts(row),
      extra: row.overflow === true || (isId && row.overflow !== false),
    });
  }
  return [...result.values()];
}

export function readExtras(file: string): string[] {
  try {
    const { extraModels } = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    if (
      !Array.isArray(extraModels) ||
      !extraModels.every((v) => typeof v === "string" && versioned.test(v))
    )
      throw Error();
    return [...new Set<string>(extraModels)];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw Error("Invalid models.json. Use an extraModels array of exact Claude model IDs.");
  }
}

export function chooseModels(all: Choice[], extras: string[]) {
  return all.filter((m) => !m.extra || extras.includes(m.slug));
}

// Metadata only. Never send a user message or persist the init response (it includes account data).
export function discover(runtime: Runtime): Promise<Choice[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      runtime.binary,
      [
        "-p",
        "--restricted",
        "--tools",
        "",
        "--strict-mcp-config",
        "--setting-sources",
        "",
        "--no-session-persistence",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
      ],
      {
        cwd: runtime.cwd,
        env: claudeEnv(runtime.binary),
        windowsHide: true,
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
    const stream = createInterface({ input: child.stdout });
    let done = false;
    const timeout = setTimeout(() => finish(), 5000);
    function finish(data?: Choice[]) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      stream.close();
      child.kill();
      if (data?.some((m) => !m.extra)) resolve(data);
      else reject(Error("Claude Code did not return a usable model list."));
    }
    child.once("error", () => finish());
    child.once("close", () => finish());
    child.stdin.on("error", () => finish());
    stream.on("error", () => finish());
    stream.on("line", (line) => {
      try {
        const msg = JSON.parse(line);
        if (msg.type === "control_response" && msg.response?.request_id === "duet") {
          const rows = msg.response.response?.models;
          finish(Array.isArray(rows) ? choices(rows) : undefined);
        }
      } catch {
        /* Ignore CLI diagnostics. */
      }
    });
    child.stdin.end(
      JSON.stringify({
        type: "control_request",
        request_id: "duet",
        request: { subtype: "initialize" },
      }) + "\n",
    );
  });
}

export function modelSource(runtime: Runtime, probe = discover) {
  let last = fallback,
    deadline = 0,
    stamp = 0,
    flight: Promise<void> | undefined;
  const file = runtime.modelsFile ?? join(runtime.cwd, "..", "models.json");
  return async () => {
    let mtime = 0;
    try {
      mtime = statSync(runtime.binary).mtimeMs;
    } catch {}
    if (!flight && (Date.now() >= deadline || stamp !== mtime)) {
      stamp = mtime;
      flight = probe(runtime)
        .then(
          (values) => {
            last = values;
            deadline = Date.now() + 300000;
          },
          () => {
            deadline = Date.now() + 30000;
          },
        )
        .finally(() => {
          flight = undefined;
        });
    }
    if (flight) await flight;
    try {
      return chooseModels(last, readExtras(file));
    } catch {
      return chooseModels(last, []);
    }
  };
}
