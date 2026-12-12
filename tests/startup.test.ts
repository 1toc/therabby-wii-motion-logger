import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../hub/core.js";
import { serveAvailable } from "../hub/api/server.js";

test("occupied startup port falls back without leaking Hub subscriptions; explicit port remains fixed", async () => {
  const blocker = createServer();
  await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));
  const preferred = (blocker.address() as { port: number }).port;
  const folder = mkdtempSync(join(tmpdir(), "therabby-startup-")),
    hub = new Hub(folder);
  try {
    await assert.rejects(
      () => serveAvailable(hub, process.cwd(), preferred, false),
      { code: "EADDRINUSE" },
    );
    assert.equal(hub.listenerCount("frame"), 0);
    assert.equal(hub.listenerCount("state"), 0);
    const api = await serveAvailable(hub, process.cwd(), preferred);
    try {
      assert.ok(api.port > preferred);
      assert.equal(
        (await fetch(`http://127.0.0.1:${api.port}/api/state`)).status,
        200,
      );
      assert.equal(
        (
          await fetch(`http://127.0.0.1:${api.port}/api/state`, {
            headers: { Origin: "https://external.example" },
          })
        ).status,
        403,
      );
      assert.equal(hub.listenerCount("frame"), 1);
    } finally {
      await api.close();
    }
    assert.equal(hub.listenerCount("frame"), 0);
    await assert.rejects(
      () => serveAvailable(hub, process.cwd(), NaN),
      /THERABBY_PORT/,
    );
  } finally {
    await hub.close();
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
    rmSync(folder, { recursive: true, force: true });
  }
});
