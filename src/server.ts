import { closeWorkers } from "./claude.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRouter, type Settings } from "./router.ts";
const settings: Settings = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "state.json"), "utf8"),
);
if (!/^[a-f0-9]{64}$/.test(settings.token) || !Number.isInteger(settings.port))
  throw Error("Invalid Duet settings");
const server = createRouter(settings);
server.listen(settings.port, "127.0.0.1");
server.on("close", closeWorkers);
