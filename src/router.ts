import http, { type IncomingMessage, type ServerResponse } from "node:http";
import https from "node:https";
import { zstdDecompressSync, gunzipSync } from "node:zlib";
import { modelSource } from "./models.ts";
import { effortForTurn } from "./effort.ts";
import { merge, type CatalogChoice } from "./catalog.ts";
import { validateRequest } from "./request.ts";
import { responseObject, createResponseStream } from "./responses.ts";
import { runClaude, type Runtime } from "./claude.ts";

const limit = 128 * 1024 * 1024;
type Reply = ServerResponse<IncomingMessage>;

function fail(res: Reply, status: number, message: string) {
  if (res.destroyed || res.writableEnded) return;
  const error = { type: "invalid_request_error", message };
  if (res.headersSent) {
    res.end("event: error\ndata: " + JSON.stringify({ type: "error", error, message }) + "\n\n");
    return;
  }
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ error }));
}

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new RangeError("Payload limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function decode(body: Buffer, encoding?: string) {
  const opts = { maxOutputLength: limit };
  switch (encoding) {
    case "zstd":
      return zstdDecompressSync(body, opts);
    case "gzip":
      return gunzipSync(body, opts);
    case undefined:
    case "identity":
      return body;
    default:
      throw Error("Unsupported encoding");
  }
}

// Use a fixed HTTPS origin. Never forward our local path prefix or browser cookies.
function forward(
  req: IncomingMessage,
  res: Reply,
  path: string,
  body: Buffer,
  choices?: readonly CatalogChoice[],
) {
  const headers = { ...req.headers };
  for (const k of [
    "connection",
    "upgrade",
    "transfer-encoding",
    "proxy-authorization",
    "cookie",
    "origin",
    "referer",
    "host",
    "content-length",
    "te",
    "trailer",
  ])
    delete headers[k];
  if (body.length) headers["content-length"] = String(body.length);
  const models = path.split("?")[0] === "/models";
  if (models) {
    headers["accept-encoding"] = "identity";
    delete headers["if-none-match"];
  }
  const upstream = https.request(
    { hostname: "chatgpt.com", path: "/backend-api/codex" + path, method: req.method, headers },
    async (r) => {
      r.on("error", () => res.destroy());
      if (models && r.statusCode === 200) {
        try {
          const data = JSON.parse(
            decode(await readBody(r), r.headers["content-encoding"]).toString(),
          );
          if (!Array.isArray(data.models)) throw Error("Missing models");
          data.models = merge(data.models, choices);
          res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify(data));
        } catch {
          fail(res, 502, "Unexpected Codex model catalog. Check for Duet updates.");
        }
      } else {
        const h = { ...r.headers };
        delete h.connection;
        delete h["set-cookie"];
        res.writeHead(r.statusCode ?? 502, h);
        r.pipe(res);
      }
    },
  );
  res.on("close", () => upstream.destroy());
  upstream.on("error", () => fail(res, 502, "OpenAI transport failed"));
  upstream.setTimeout(300000, () => upstream.destroy());
  upstream.end(body);
}

export type Settings = Runtime & { token: string; port: number; version: string; control: string };
export function createRouter(
  settings: Settings,
  infer = runClaude,
  relay = forward,
  getModels = modelSource(settings),
) {
  const prefix = "/" + settings.token;
  let active = 0;
  const server = http.createServer(async (req, res) => {
    try {
      const addr = server.address();
      if (
        !addr ||
        typeof addr === "string" ||
        req.headers.host !== "127.0.0.1:" + addr.port ||
        req.headers.origin !== undefined ||
        req.headers["sec-fetch-site"] ||
        !req.url?.startsWith(prefix + "/")
      )
        return fail(res, 403, "Forbidden");
      const path = req.url.slice(prefix.length),
        endpoint = path.split("?")[0];
      if (endpoint === "/health" && req.method === "GET") {
        res.end(JSON.stringify({ service: "duet", version: settings.version, active }));
        return;
      }
      if (
        endpoint === "/stop" &&
        req.method === "POST" &&
        settings.control &&
        req.headers["x-duet-control"] === settings.control
      ) {
        if (active) return fail(res, 409, "Wait for active requests");
        res.end("Stopping");
        server.close();
        return;
      }
      if (!req.headers.authorization) return fail(res, 403, "Missing Codex authorization");
      if (req.method === "GET" && endpoint === "/models")
        return relay(req, res, path, Buffer.alloc(0), await getModels());
      if (req.method !== "POST" || !/^\/responses(?:\/[a-zA-Z0-9_-]+)*$/.test(endpoint))
        return fail(res, 404, "Unsupported route");
      const body = await readBody(req);
      const data = JSON.parse(decode(body, req.headers["content-encoding"]).toString());
      if (typeof data.model !== "string") return fail(res, 400, "Missing model");
      if (!data.model.startsWith("claude-")) {
        active++;
        res.once("close", () => active--);
        return relay(req, res, path, body);
      }
      const choice = (await getModels()).find((m) => m.slug === data.model);
      if (!choice || endpoint !== "/responses")
        return fail(res, 400, "Unsupported Claude operation. Try a new thread.");
      if (active >= 8) return fail(res, 429, "Claude is busy");
      const input = validateRequest(data);
      let effort;
      try {
        effort = effortForTurn(input, choice.efforts);
      } catch {
        return fail(
          res,
          400,
          "Unsupported reasoning effort. Choose one of: " + choice.efforts.join(", "),
        );
      }
      const ctrl = new AbortController();
      res.once("close", () => {
        if (!res.writableEnded) ctrl.abort();
      });
      const write = (frame: string) => {
        if (res.destroyed || res.writableEnded) return;
        if (!res.headersSent)
          res.writeHead(200, {
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-store, no-transform",
            "x-accel-buffering": "no",
          });
        res.write(frame);
      };
      const stream = input.stream ? createResponseStream(input, write) : undefined;
      const beat = stream ? setInterval(() => write(": keep-alive\n\n"), 15000) : undefined;
      active++;
      try {
        const output = await infer(
          input,
          ctrl.signal,
          {
            binary: settings.binary,
            cwd: settings.cwd,
            target: choice.target,
            effort,
          },
          stream?.push,
        );
        if (ctrl.signal.aborted) return;
        const response = responseObject(input, output);
        if (stream) {
          stream.finish(response);
          res.end();
        } else {
          res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify(response));
        }
      } catch {
        fail(
          res,
          400,
          "Claude Code failed. Check Claude login, usage limits and CLI compatibility with duet doctor.",
        );
      } finally {
        clearInterval(beat);
        active--;
      }
    } catch (e) {
      fail(res, e instanceof RangeError ? 413 : 400, "Invalid or unsupported Codex request");
    }
  });
  // Let Codex negotiate HTTP streaming. WebSocket frames are stateful deltas.
  server.on("upgrade", (_req, s) =>
    s.end("HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"),
  );
  return server;
}
