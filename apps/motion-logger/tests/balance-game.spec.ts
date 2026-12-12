import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { WebSocket as NodeWebSocket } from "ws";
import { emptyFrame, type HubState } from "../../../shared/types.js";

test("balance rules are simple, level input succeeds at ten seconds, results keep their original difficulty", async ({
  page,
}) => {
  test.setTimeout(45000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const f = await fixture(page),
    { panel } = f;
  try {
    await expect(panel.getByTestId("balance-hole")).toHaveCount(4);
    await expect(
      panel.getByText("ボールを穴に落とさず、10秒キープ。"),
    ).toBeVisible();
    await expect(panel.getByText("GOAL", { exact: true })).toHaveCount(0);
    await panel.getByLabel("水平キープの難易度").selectOption("hard");
    await expect(panel.getByTestId("balance-hole")).toHaveCount(8);
    await panel.getByLabel("水平キープの難易度").selectOption("easy");
    await page.screenshot({
      path: join(tmpdir(), "therabby-balance-desktop.png"),
    });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: join(tmpdir(), "therabby-balance-mobile.png"),
      fullPage: true,
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await panel.getByRole("button", { name: "水平に持ってスタート" }).click();
    await expect(
      panel.getByRole("button", { name: "終了して保存", exact: true }),
    ).toBeVisible();
    await expect(panel.getByLabel("水平キープの難易度")).toBeDisabled();
    await page.waitForTimeout(500);
    await expect(panel.getByTestId("balance-ball")).toHaveAttribute(
      "data-x",
      "0.5000",
    );
    await expect(panel.getByTestId("balance-ball")).toHaveAttribute(
      "data-y",
      "0.5000",
    );
    expect(
      Number(
        (await panel.getByTestId("balance-remaining").textContent())!.replace(
          " 秒",
          "",
        ),
      ),
    ).toBeGreaterThan(9);
    await expect(panel.getByText("10秒キープ成功！")).toBeVisible({
      timeout: 12000,
    });
    await expect(
      panel.getByText("動作CSVと条件JSONはHubに保存済みです。"),
    ).toBeVisible();
    await expect(panel.getByTestId("balance-falls")).toHaveText("0 回");
    const end = f.commands.find((c) => c.action === "record.stop")!.args
      .gameResult;
    expect(end.game).toBe("balance-holes");
    expect(end.keptMs).toBe(10000);
    expect(end.bestMs).toBe(10000);
    expect(end.falls).toBe(0);
    expect(end.path).toBeUndefined();
    expect(end.dataSource).toBe("LIVE");
    expect(
      f.commands.some(
        (c) =>
          c.action === "marker" && c.args.text.startsWith("balance_complete:"),
      ),
    ).toBe(true);
    expect(
      f.commands.some(
        (c) =>
          c.action === "simulation.tilt" ||
          c.action === "zero" ||
          c.action === "calibrate",
      ),
    ).toBe(false);
    const downloading = page.waitForEvent("download");
    await panel
      .getByRole("button", { name: "結果CSVを保存", exact: true })
      .click();
    const dl = await downloading,
      csv = readFileSync((await dl.path())!, "utf8");
    expect(dl.suggestedFilename()).toBe(`${f.state.recording.id}-balance.csv`);
    expect(csv).toContain('"LIVE","summary"');
    expect(csv.match(/"path"/g)!.length).toBeGreaterThan(80);
    await panel.getByLabel("水平キープの難易度").selectOption("hard");
    await expect(panel.getByTestId("balance-result-settings")).toHaveText(
      "難易度：やさしい ／ 目標10秒",
    );
    await page.reload();
    await page.getByRole("button", { name: "ミニゲーム", exact: true }).click();
    await page.getByRole("button", { name: "水平キープ", exact: true }).click();
    await expect(panel.getByLabel("水平キープの難易度")).toHaveValue("hard");
    await expect(panel.getByTestId("balance-result-settings")).toHaveText(
      "難易度：やさしい ／ 目標10秒",
    );
    expect(f.errors).toEqual([]);
  } finally {
    f.close();
  }
});

test("fall resets the timer, level input retries, pause/timeout/device guards and failed save work", async ({
  page,
}) => {
  const f = await fixture(page),
    { panel } = f;
  try {
    await panel.getByRole("button", { name: "水平に持ってスタート" }).click();
    await expect(
      panel.getByRole("button", { name: "終了して保存", exact: true }),
    ).toBeVisible();
    f.tilt(20, 20);
    await expect(panel.getByTestId("balance-falls")).toHaveText("1 回");
    await expect(panel.getByTestId("balance-remaining")).toHaveText("10.0 秒");
    await expect(panel.getByTestId("balance-ball")).toHaveAttribute(
      "data-fallen",
      "true",
    );
    await page.waitForTimeout(400);
    await expect(panel.getByTestId("balance-falls")).toHaveText("1 回");
    await panel.getByRole("button", { name: "一時停止", exact: true }).click();
    await expect(
      panel.getByText("水平に戻すと、もう一度", { exact: true }),
    ).toHaveCount(0);
    await panel.getByRole("button", { name: "プレイを再開" }).click();
    await expect(
      panel.getByRole("button", { name: "一時停止", exact: true }),
    ).toBeVisible();
    f.tilt(0, 0);
    await expect(panel.getByTestId("balance-ball")).toHaveAttribute(
      "data-fallen",
      "false",
    );
    await expect(panel.getByTestId("balance-ball")).toHaveAttribute(
      "data-x",
      "0.5000",
    );
    await page.keyboard.press("ArrowRight");
    expect(f.commands.some((c) => c.action === "simulation.tilt")).toBe(false);
    await panel.getByRole("button", { name: "一時停止", exact: true }).click();
    const remaining = await panel
      .getByTestId("balance-remaining")
      .textContent();
    await page.waitForTimeout(250);
    await expect(panel.getByTestId("balance-remaining")).toHaveText(remaining!);
    f.frame.deviceId = "different";
    f.send();
    await expect(
      panel.getByRole("button", { name: "プレイを再開" }),
    ).toBeDisabled();
    f.frame.deviceId = "balance-ui-fixture";
    f.send();
    await panel.getByRole("button", { name: "プレイを再開" }).click();
    await expect(
      panel.getByRole("button", { name: "一時停止", exact: true }),
    ).toBeVisible();
    f.flowing(false);
    await expect(
      panel.getByRole("button", { name: "プレイを再開" }),
    ).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "プレイを再開" }),
    ).toBeDisabled();
    f.flowing(true);
    f.send();
    await panel.getByRole("button", { name: "プレイを再開" }).click();
    await expect(
      panel.getByRole("button", { name: "一時停止", exact: true }),
    ).toBeVisible();
    f.failStop(true);
    await panel
      .getByRole("button", { name: "終了して保存", exact: true })
      .click();
    await expect(panel.getByRole("alert")).toContainText(
      "水平キープの保存失敗テスト",
    );
    await expect(
      panel.getByText("動作CSVと条件JSONはHubに保存済みです。"),
    ).toHaveCount(0);
    f.failStop(false);
    await panel.getByRole("button", { name: "保存を再試行" }).click();
    await expect(
      panel.getByText("動作CSVと条件JSONはHubに保存済みです。"),
    ).toBeVisible();
    expect(f.errors).toEqual([]);
  } finally {
    f.close();
  }
});

test("real Hub SIMULATION records a hole fall, retry and ten-second keep as balance data", async ({
  page,
  request,
}) => {
  test.setTimeout(45000);
  let ownSession: string | null = null;
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "内容を確認して開始" }).click();
    await page.getByRole("button", { name: "SIMULATION", exact: true }).click();
    await page.getByRole("button", { name: "接続", exact: true }).click();
    await page.getByRole("button", { name: "ミニゲーム", exact: true }).click();
    await page.getByRole("button", { name: "水平キープ", exact: true }).click();
    const panel = page.getByRole("region", { name: "水平キープ" });
    await panel.getByRole("button", { name: "水平に持ってスタート" }).click();
    await expect(
      panel.getByRole("button", { name: "終了して保存", exact: true }),
    ).toBeVisible();
    ownSession = (await (await request.get("/api/state")).json()).recording.id;
    await page.keyboard.down("ArrowRight");
    await page.keyboard.down("ArrowUp");
    await expect(panel.getByTestId("balance-falls")).toHaveText("1 回");
    await page.keyboard.up("ArrowRight");
    await page.keyboard.up("ArrowUp");
    await expect(panel.getByTestId("balance-ball")).toHaveAttribute(
      "data-fallen",
      "false",
    );
    await panel.getByRole("button", { name: "一時停止", exact: true }).click();
    await panel.getByRole("button", { name: "プレイを再開" }).click();
    await expect(
      panel.getByRole("button", { name: "一時停止", exact: true }),
    ).toBeVisible();
    await expect(panel.getByText("10秒キープ成功！")).toBeVisible({
      timeout: 13000,
    });
    await expect(
      panel.getByText("動作CSVと条件JSONはHubに保存済みです。"),
    ).toBeVisible();
    const meta = await (
      await request.get(`/recordings/${ownSession}.json`)
    ).json();
    const csv = await (
      await request.get(`/recordings/${ownSession}.csv`)
    ).text();
    expect(meta.dataSource).toBe("SIMULATION");
    expect(meta.gameResult.game).toBe("balance-holes");
    expect(meta.gameResult.reason).toBe("completed");
    expect(meta.gameResult.falls).toBe(1);
    expect(meta.gameResult.keptMs).toBe(10000);
    expect(meta.gameResult.bestMs).toBe(10000);
    expect(csv).toContain("balance_fall:seq=");
    expect(csv).toContain("balance_retry:seq=");
    expect(csv).toContain("balance_end:completed");
    await page.screenshot({
      path: join(tmpdir(), "therabby-balance-result.png"),
      fullPage: true,
    });
  } finally {
    await page.keyboard.up("ArrowRight").catch(() => {});
    await page.keyboard.up("ArrowUp").catch(() => {});
    const current = await (await request.get("/api/state")).json();
    if (
      ownSession &&
      current.mode === "SIMULATION" &&
      current.recording.id === ownSession &&
      ["recording", "paused"].includes(current.recording.state)
    )
      await stopOwnRecording(new URL(page.url()).host, ownSession);
  }
});

async function stopOwnRecording(host: string, sessionId: string) {
  const ws = new NodeWebSocket(`ws://${host}/ws`);
  let timeout: ReturnType<typeof setTimeout>;
  try {
    await new Promise<void>((resolve, reject) => {
      timeout = setTimeout(
        () => reject(new Error("Test recording cleanup timed out")),
        3000,
      );
      ws.once("open", () =>
        ws.send(
          JSON.stringify({
            id: "maze-test-cleanup",
            action: "record.stop",
            args: { sessionId },
          }),
        ),
      );
      ws.on("message", (bytes) => {
        const m = JSON.parse(String(bytes));
        if (m.type === "result" && m.id === "maze-test-cleanup")
          m.ok ? resolve() : reject(new Error(m.error));
      });
      ws.once("error", reject);
    });
  } finally {
    clearTimeout(timeout!);
    ws.close();
  }
}

async function fixture(page: Page) {
  const frame = emptyFrame("LIVE", "balance-ui-fixture");
  frame.connection.connected = true;
  frame.quality.stale = false;
  frame.acceleration = {
    x: 0,
    y: 0,
    z: 1,
    valid: true,
    unit: "g",
    timestamp: Date.now(),
  };
  frame.buttons.valid = true;
  frame.buttons.timestamp = Date.now();
  frame.buttons.values.A = true;
  const state: HubState = {
    mode: "LIVE",
    connected: true,
    device: {
      id: frame.deviceId,
      path: frame.deviceId,
      name: "Balance UI fixture",
      vendorId: 0,
      productId: 0,
      verifiedHardware: false,
    },
    error: null,
    scenario: "still",
    calibration: { status: "uncalibrated", progress: 0, message: "" },
    recording: {
      id: null,
      state: "idle",
      samples: 0,
      durationMs: 0,
      note: "",
      conditions: "",
      error: null,
    },
  };
  const commands: { action: string; args: Record<string, any> }[] = [],
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const timers: ReturnType<typeof setInterval>[] = [];
  let send = () => {},
    flowing = true,
    failStop = false;
  await page.routeWebSocket("**/ws", (ws) => {
    send = () => {
      if (!flowing) return;
      frame.timestamp = Date.now();
      frame.sequence++;
      ws.send(JSON.stringify({ type: "state", state }));
      ws.send(JSON.stringify({ type: "frame", frame }));
    };
    ws.onMessage((bytes) => {
      const m = JSON.parse(String(bytes));
      commands.push(m);
      if (m.action === "record.start")
        state.recording = {
          ...state.recording,
          id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
          state: "recording",
          note: m.args.note,
          conditions: m.args.conditions,
        };
      if (m.action === "record.stop" && failStop) {
        ws.send(
          JSON.stringify({
            type: "result",
            id: m.id,
            ok: false,
            error: "水平キープの保存失敗テスト",
          }),
        );
        return;
      }
      if (m.action === "record.stop") state.recording.state = "stopped";
      if (m.action === "record.resume") state.recording.state = "recording";
      send();
      ws.send(
        JSON.stringify({ type: "result", id: m.id, ok: true, result: state }),
      );
    });
    send();
    const timer = setInterval(send, 20);
    timers.push(timer);
    ws.onClose(() => clearInterval(timer));
  });
  await page.goto("/");
  await page.getByRole("button", { name: "内容を確認して開始" }).click();
  await page.getByRole("button", { name: "ミニゲーム", exact: true }).click();
  await page.getByRole("button", { name: "水平キープ", exact: true }).click();
  const panel = page.getByRole("region", { name: "水平キープ" });
  const tilt = (x: number, y: number) => {
    const ax = Math.sin((x * Math.PI) / 180),
      ay = Math.sin((y * Math.PI) / 180);
    frame.acceleration = {
      x: ax,
      y: ay,
      z: Math.sqrt(1 - ax * ax - ay * ay),
      valid: true,
      unit: "g",
      timestamp: Date.now(),
    };
    send();
  };
  return {
    frame,
    state,
    panel,
    commands,
    errors,
    send,
    tilt,
    flowing: (v: boolean) => {
      flowing = v;
    },
    failStop: (v: boolean) => {
      failStop = v;
    },
    close: () => timers.forEach((t) => clearInterval(t)),
  };
}
