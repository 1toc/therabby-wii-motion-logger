import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { Hub } from "./core.js";
import { serveAvailable } from "./api/server.js";
const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const hub = new Hub(root);
hub.start();
const requestedPort = Number(process.env.THERABBY_PORT ?? 8765);
const api = await serveAvailable(
  hub,
  root,
  requestedPort,
  !process.env.THERABBY_PORT,
).catch(async (e) => {
  await hub.close();
  console.error(
    `Hubを起動できません: ${String(e)}\nポート使用中の場合は THERABBY_PORT に別の番号を設定してください。`,
  );
  process.exit(1);
});
const port = api.port;
if (port !== requestedPort)
  console.log(
    `ポート${requestedPort}は使用中のため、空いているポート${port}で起動しました。`,
  );
console.log(
  `Therabby Wii Hub v0.1 — http://127.0.0.1:${port}\n研究・技術検証用 / 実機検証待ち / 初期モード LIVE（未接続）`,
);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await hub.close();
  await api.close();
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
