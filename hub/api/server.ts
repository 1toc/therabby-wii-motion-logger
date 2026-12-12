import { createServer } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { resolve, join, extname, sep } from "node:path";
import { WebSocketServer, WebSocket } from "ws";
import type { Hub } from "../core.js";
const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".csv": "text/csv; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};
export async function serve(hub: Hub, root: string, port = 8765) {
  const origin = `http://127.0.0.1:${port}`,
    hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const allowedOrigin = (o: string | undefined) =>
    !o || o === origin || o === `http://localhost:${port}`;
  const server = createServer((req, res) => {
    if (
      !hosts.has(req.headers.host ?? "") ||
      !allowedOrigin(req.headers.origin)
    ) {
      res.writeHead(403).end();
      return;
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'",
    );
    if (req.method !== "GET") {
      res.writeHead(405).end();
      return;
    }
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? "/", origin).pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (pathname === "/api/state") {
      res.setHeader("Content-Type", mime[".json"]);
      res.end(JSON.stringify(hub.state()));
      return;
    }
    if (pathname === "/api/tennis/sessions") {
      res.setHeader("Content-Type", mime[".json"]);
      res.end(JSON.stringify(hub.tennis.list()));
      return;
    }
    const recording = pathname.match(
      /^\/recordings\/([a-f0-9-]{36}(?:-tennis)?)\.(csv|json)$/,
    );
    const staticRoot = resolve(root, "dist");
    const file = recording
      ? join(hub.folder, "recordings", recording[1] + "." + recording[2])
      : resolve(
          staticRoot,
          "." +
            (pathname === "/"
              ? "/index.html"
              : pathname === "/tennis/report" || pathname === "/tennis/report/"
                ? "/tennis/report/index.html"
                : pathname === "/tennis" || pathname === "/tennis/"
                  ? "/tennis/index.html"
                  : pathname),
        );
    if (
      (!recording && !file.startsWith(staticRoot + sep)) ||
      !existsSync(file) ||
      !statSync(file).isFile()
    ) {
      res
        .writeHead(404, { "Content-Type": "text/plain; charset=utf-8" })
        .end("ファイルがありません。npm run build を実行してください");
      return;
    }
    if (recording)
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${recording[1]}.${recording[2]}"`,
      );
    res.setHeader(
      "Content-Type",
      mime[extname(file)] ?? "application/octet-stream",
    );
    createReadStream(file)
      .on("error", () => res.destroy())
      .pipe(res);
  });
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 16384,
    perMessageDeflate: false,
  });
  server.on("upgrade", (req, socket, head) => {
    if (
      req.url !== "/ws" ||
      !hosts.has(req.headers.host ?? "") ||
      !allowedOrigin(req.headers.origin)
    ) {
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) =>
      wss.emit("connection", ws, req),
    );
  });
  const send = (ws: WebSocket, value: unknown) => {
    if (ws.readyState === WebSocket.OPEN) {
      if (ws.bufferedAmount > 1024 * 1024) {
        ws.close(1013, "Consumer too slow; reconnect");
        return;
      }
      ws.send(JSON.stringify(value));
    }
  };
  let queue = Promise.resolve();
  wss.on("connection", (ws) => {
    send(ws, { type: "state", state: hub.state() });
    send(ws, { type: "frame", frame: hub.frame });
    let count = 0;
    let windowStart = Date.now();
    ws.on("error", () => {});
    ws.on("message", (raw) => {
      if (Date.now() - windowStart > 1000) {
        count = 0;
        windowStart = Date.now();
      }
      if (++count > 20) {
        ws.close(1008, "Rate limit");
        return;
      }
      queue = queue
        .then(async () => {
          let id: unknown = null;
          try {
            const cmd = JSON.parse(raw.toString());
            id = cmd.id;
            if (
              typeof id !== "string" ||
              typeof cmd.action !== "string" ||
              (cmd.args !== undefined &&
                (!cmd.args ||
                  typeof cmd.args !== "object" ||
                  Array.isArray(cmd.args)))
            )
              throw new Error("不正なコマンド形式");
            const result = await hub.command(cmd.action, cmd.args);
            send(ws, { type: "result", id, ok: true, result });
          } catch (e) {
            send(ws, { type: "result", id, ok: false, error: String(e) });
          }
        })
        .catch(() => {});
    });
  });
  const frame = (f: unknown) =>
    wss.clients.forEach((ws) => send(ws, { type: "frame", frame: f }));
  const state = (s: unknown) =>
    wss.clients.forEach((ws) => send(ws, { type: "state", state: s }));
  hub.on("frame", frame);
  hub.on("state", state);
  let savedStatus = "";
  const heartbeat = setInterval(() => {
    state(hub.state());
    if (hub.calibration.status === "success" && savedStatus !== "success") {
      try {
        hub.persistCalibration();
      } catch (e) {
        hub.error = "校正履歴の保存エラー: " + String(e);
      }
    }
    savedStatus = hub.calibration.status;
  }, 250);
  try {
    await new Promise<void>((resolve, reject) => {
      const failed = (error: Error) => reject(error);
      server.once("error", failed);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", failed);
        resolve();
      });
    });
  } catch (error) {
    clearInterval(heartbeat);
    hub.off("frame", frame);
    hub.off("state", state);
    wss.close();
    throw error;
  }
  return {
    server,
    wss,
    close: async () => {
      clearInterval(heartbeat);
      hub.off("frame", frame);
      hub.off("state", state);
      for (const ws of wss.clients) ws.terminate();
      await new Promise<void>((r) => wss.close(() => r()));
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

/** Bind directly; do not probe and then race another process for the port. */
export async function serveAvailable(
  hub: Hub,
  root: string,
  preferred = 8765,
  allowFallback = true,
) {
  if (!Number.isInteger(preferred) || preferred < 1 || preferred > 65535)
    throw new Error("THERABBY_PORT は1〜65535の整数を指定してください");
  const last = allowFallback ? Math.min(preferred + 20, 65535) : preferred;
  for (let port = preferred; port <= last; port++) {
    try {
      return { ...(await serve(hub, root, port)), port };
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !== "EADDRINUSE" ||
        port === last
      )
        throw error;
    }
  }
  throw new Error("起動用のポートを確保できません");
}
