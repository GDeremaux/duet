import { parse } from "smol-toml";
import { isDeepStrictEqual } from "node:util";
import { randomBytes } from "node:crypto";
import { readFileSync, renameSync, writeFileSync, lstatSync, rmSync } from "node:fs";

export function endpoint({ port, token }) {
  return "http://127.0.0.1:" + port + "/" + token;
}
export function editConfig(source, url, remove = false) {
  const config = parse(source);
  const nl = source.includes("\r\n") ? "\r\n" : "\n";
  if (!remove) {
    if (
      (config.model_provider && config.model_provider !== "openai") ||
      config.model_catalog_json !== undefined
    )
      throw Error("Custom provider or catalog detected. Resolve the conflict first.");
    if (config.openai_base_url === url) return source;
    if (config.openai_base_url !== undefined)
      throw Error("Refusing to overwrite an existing openai_base_url.");
    const out = 'openai_base_url = "' + url + '"' + nl + source;
    if (parse(out).openai_base_url !== url) throw Error("Cannot safely install Duet.");
    return out;
  }
  if (config.openai_base_url !== url)
    throw Error("The endpoint changed. Refusing to edit your configuration.");
  let out = source.replace(/^[ \t]*openai_base_url\s*=.*(?:\r?\n|$)/m, "");
  delete config.openai_base_url;
  if (/^claude-(haiku|opus|sonnet|fable)$/.test(config.model)) {
    out = out.replace(/^[ \t]*model\s*=.*(?:\r?\n|$)/m, "");
    delete config.model;
  }
  if (!isDeepStrictEqual(config, parse(out)))
    throw Error("Cannot safely edit config.toml. Check the recovery guide.");
  return out;
}

export function readConfig(file) {
  try {
    if (!lstatSync(file).isFile()) throw Error("Expected a regular config.toml (no symlinks).");
    const text = readFileSync(file, "utf8");
    try {
      parse(text);
    } catch {
      throw Error("Codex configuration is not valid TOML.");
    }
    return text;
  } catch (e) {
    if (e.code === "ENOENT") return "";
    throw e;
  }
}

export function atomic(file, text) {
  const tmp = file + "." + randomBytes(8).toString("hex") + ".tmp";
  try {
    writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}
