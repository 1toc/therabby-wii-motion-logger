import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { emptyFrame, type HubState } from "../../../shared/types.js";

async function fixture(page: Page, source: "LIVE" | "SIMULATION" = "LIVE") {
  const frame = emptyFrame(source, "tilt-ui-fixture");
  frame.connection.connected = true;
  frame.quality.stale = false;
  frame.acceleration = {
    x: 0,
    y: 0,
    z: 1,
    unit: "g",
    valid: true,
    timestamp: Date.now(),
  };
  frame.buttons = { values: { A: true }, valid: true, timestamp: Date.now() };
  // No valid gyro, no pose, and no gyro calibration: one-axis game must still work.
  const state: HubState = {
    mode: source,
    connected: true,
    device: {
      id: frame.deviceId,
      path: frame.deviceId,
      name: "Tilt UI fixture",
      vendorId: 0,
      productId: 0,
      verifiedHardware: false,
    },
    error: null,
    recording: {
      id: null,
      state: "idle",
      samples: 0,
      durationMs: 0,
      note: "",
      conditions: "",
      error: null,
    },
    scenario: "still",
    calibration: { status: "uncalibrated", progress: 0, message: "" },
  };
  const commands: { action: string; args: Record<string, any> }[] = [],
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  let send = () => {},
    flowing = true,
    failStop = false;
  const timers: ReturnType<typeof setInterval>[] = [];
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
          id: "11111111-2222-4333-8444-555555555555",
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
            error: "保存失敗テスト",
          }),
        );
        return;
      }
      if (m.action === "record.stop") state.recording.state = "stopped";
      if (m.action === "record.resume") state.recording.state = "recording";
      if (m.action === "scenario") state.scenario = m.args.scenario;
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
  const panel = page.getByRole("region", { name: "傾けてターゲット" });
  const tilt = (normalized: number, fullScaleDegrees = 20) => {
    const degrees =
      Math.sign(normalized) *
      (Math.abs(normalized) * (fullScaleDegrees - 0.6) + 0.6);
    frame.acceleration.x = Math.sin((degrees * Math.PI) / 180);
    frame.acceleration.z = Math.cos((degrees * Math.PI) / 180);
    send();
  };
  const a = async () => {
    frame.buttons.values.A = false;
    send();
    await page.waitForTimeout(8);
    frame.buttons.values.A = true;
    send();
    await page.waitForTimeout(8);
  };
  const moveToTarget = async (fullScaleDegrees = 20) => {
    tilt(
      Number(await panel.getByTestId("tilt-target").getAttribute("data-x")),
      fullScaleDegrees,
    );
    await expect(panel.getByRole("status")).toContainText("枠内です");
    await page.waitForTimeout(100); // settle rather than testing the first edge of the hit boundary
  };
  return {
    frame,
    state,
    panel,
    commands,
    errors,
    send,
    tilt,
    a,
    moveToTarget,
    flow: (next: boolean) => {
      flowing = next;
    },
    failStop: (next: boolean) => {
      failStop = next;
    },
    close: () => {
      for (const t of timers) clearInterval(t);
    },
  };
}

test("tilt game receives Wii A edges, pauses across screens, completes and exports correlated results", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const f = await fixture(page),
    { panel } = f;
  try {
    await expect(
      panel.getByRole("button", { name: "中立を設定して開始" }),
    ).toBeEnabled();
    await panel.getByRole("button", { name: "中立を設定して開始" }).click();
    await expect(
      panel.getByRole("button", { name: "終了して保存" }),
    ).toBeVisible();
    await expect(panel.getByTestId("tilt-score")).toHaveText("0 / 5");
    await f.a();
    await expect(panel.getByTestId("tilt-misses")).toHaveText("1");
    await f.moveToTarget(); // A is still held; getting into the target is not a hit.
    await expect(panel.getByTestId("tilt-score")).toHaveText("0 / 5");
    await page.screenshot({
      path: join(tmpdir(), "therabby-tilt-desktop.png"),
    });
    await f.a();
    await expect(panel.getByTestId("tilt-score")).toHaveText("1 / 5");
    await page
      .getByRole("button", { name: "ダッシュボード", exact: true })
      .click();
    await page.waitForTimeout(150);
    await page.getByRole("button", { name: "ミニゲーム", exact: true }).click();
    await expect(
      panel.getByRole("button", { name: "ゲームを再開", exact: true }),
    ).toBeVisible();
    const elapsed = await panel.getByTestId("tilt-time").textContent();
    await page.waitForTimeout(300);
    await expect(panel.getByTestId("tilt-time")).toHaveText(elapsed!);
    await panel
      .getByRole("button", { name: "ゲームを再開", exact: true })
      .click();
    await f.moveToTarget();
    await expect(panel.getByTestId("tilt-score")).toHaveText("1 / 5");
    for (let hits = 2; hits <= 5; hits++) {
      await f.moveToTarget();
      await f.a();
      await expect(panel.getByTestId("tilt-score")).toHaveText(`${hits} / 5`);
    }
    await expect(
      panel.getByText("5つのターゲットをクリアしました！"),
    ).toBeVisible();
    await expect(
      panel.getByText("動作CSVと条件JSONはHubに保存済みです。"),
    ).toBeVisible();
    const stop = f.commands.find((c) => c.action === "record.stop")!;
    expect(stop.args.sessionId).toBe(f.state.recording.id);
    expect(stop.args.gameResult.successCount).toBe(5);
    expect(stop.args.gameResult.missCount).toBe(1);
    expect(
      f.commands.filter(
        (c) => c.action === "marker" && c.args.text.startsWith("tilt_hit:"),
      ),
    ).toHaveLength(5);
    expect(
      f.commands.some((c) => c.action === "zero" || c.action === "calibrate"),
    ).toBe(false);
    const downloading = page.waitForEvent("download");
    await panel
      .getByRole("button", { name: "ゲーム結果CSVを保存", exact: true })
      .click();
    const dl = await downloading,
      csv = readFileSync((await dl.path())!, "utf8");
    expect(dl.suggestedFilename()).toBe(`${f.state.recording.id}-game.csv`);
    expect(csv).toContain('"LIVE","summary"');
    expect(csv.match(/"attempt"/g)).toHaveLength(6);
    await expect(
      panel.getByRole("link", { name: "動作CSVを保存", exact: true }),
    ).toHaveAttribute("href", `/recordings/${f.state.recording.id}.csv`);
    await page.screenshot({ path: join(tmpdir(), "therabby-tilt-result.png") });
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(viewport);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: join(tmpdir(), `therabby-tilt-${viewport.width}.png`),
        fullPage: true,
      });
    }
    expect(f.errors).toEqual([]);
  } finally {
    f.close();
  }
});

test("invalid input, silent stream, device change, active recording and failed save are explicit", async ({
  page,
}) => {
  const f = await fixture(page, "SIMULATION"),
    { panel } = f;
  try {
    f.state.recording.state = "recording";
    f.state.recording.id = "another-session";
    f.send();
    await expect(
      panel.getByRole("button", { name: "中立を設定して開始" }),
    ).toBeDisabled();
    f.state.recording.state = "stopped";
    f.send();
    await panel.getByRole("button", { name: "中立を設定して開始" }).click();
    await expect(
      panel.getByRole("button", { name: "終了して保存" }),
    ).toBeVisible();
    await expect(
      panel.getByText("SIMULATION / 模擬データ", { exact: true }),
    ).toBeVisible();
    await panel
      .getByRole("button", { name: "模擬で左右に動かす", exact: true })
      .click();
    expect(
      f.commands.some(
        (c) => c.action === "scenario" && c.args.scenario === "lateral_tilt",
      ),
    ).toBe(true);
    await f.moveToTarget();
    f.state.recording.state = "paused";
    f.send();
    await expect(
      panel.getByRole("button", { name: "枠内で決定（A）" }),
    ).toBeDisabled();
    await f.a();
    await expect(panel.getByTestId("tilt-score")).toHaveText("0 / 5");
    await panel
      .getByRole("button", { name: "ゲームを再開", exact: true })
      .click();
    expect(f.commands.some((c) => c.action === "record.resume")).toBe(true);
    f.frame.acceleration.valid = false;
    f.frame.buttons.values.A = false;
    f.send();
    await expect(
      panel.getByRole("button", { name: "枠内で決定（A）" }),
    ).toBeDisabled();
    f.frame.buttons.values.A = true;
    f.send();
    await page.waitForTimeout(100);
    f.frame.acceleration.valid = true;
    f.send();
    await page.waitForTimeout(100);
    await expect(panel.getByTestId("tilt-score")).toHaveText("0 / 5");
    f.flow(false);
    await expect(
      panel.getByRole("button", { name: "ゲームを再開", exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "ゲームを再開", exact: true }),
    ).toBeDisabled();
    f.flow(true);
    f.send();
    await panel
      .getByRole("button", { name: "ゲームを再開", exact: true })
      .click();
    f.frame.deviceId = "other-device";
    f.send();
    await expect(
      panel.getByRole("button", { name: "ゲームを再開", exact: true }),
    ).toBeDisabled();
    f.frame.deviceId = "tilt-ui-fixture";
    f.send();
    f.failStop(true);
    await panel
      .getByRole("button", { name: "終了して保存", exact: true })
      .click();
    await expect(panel.getByRole("alert")).toContainText("保存失敗テスト");
    await expect(
      panel.getByText("動作CSVと条件JSONはHubに保存済みです。"),
    ).toHaveCount(0);
    f.failStop(false);
    await panel.getByRole("button", { name: "記録の終了を再試行" }).click();
    await expect(
      panel.getByText("動作CSVと条件JSONはHubに保存済みです。"),
    ).toBeVisible();
    expect(f.errors).toEqual([]);
  } finally {
    f.close();
  }
});

test("real Hub simulation saves motion CSV, events and a matching game summary", async ({
  page,
  request,
}) => {
  test.setTimeout(45000);
  await page.goto("/");
  await page.getByRole("button", { name: "内容を確認して開始" }).click();
  await page.getByRole("button", { name: "SIMULATION", exact: true }).click();
  await page.getByRole("button", { name: "接続", exact: true }).click();
  await page.getByRole("button", { name: "ミニゲーム", exact: true }).click();
  const panel = page.getByRole("region", { name: "傾けてターゲット" });
  await panel.getByLabel("操作感度", { exact: true }).selectOption("15");
  await panel.getByLabel("目標枠の幅", { exact: true }).selectOption("narrow");
  await panel.getByLabel("目標回数", { exact: true }).selectOption("10");
  await panel.getByRole("button", { name: "中立を設定して開始" }).click();
  await expect(
    panel.getByRole("button", { name: "終了して保存" }),
  ).toBeVisible();
  await panel.getByRole("button", { name: "模擬で左右に動かす" }).click();
  // Hold a real Hub-generated acceleration at the target. With the continuous
  // waveform, the ball could leave the narrow target between polling and click.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`ws://${location.host}/ws`),
          id = crypto.randomUUID();
        const timer = setTimeout(() => {
          ws.close();
          reject(new Error("Simulation input timed out"));
        }, 5000);
        ws.onopen = () =>
          ws.send(
            JSON.stringify({
              id,
              action: "simulation.tilt",
              args: { x: 8.52, y: 0 },
            }),
          );
        ws.onmessage = (e) => {
          const m = JSON.parse(e.data);
          if (m.type === "result" && m.id === id) {
            clearTimeout(timer);
            ws.close();
            m.ok ? resolve() : reject(new Error(m.error));
          }
        };
      }),
  );
  await expect
    .poll(
      async () =>
        Math.abs(
          Number(await panel.getByTestId("tilt-ball").getAttribute("data-x")) -
            0.55,
        ),
      { timeout: 16000, intervals: [30] },
    )
    .toBeLessThan(0.045);
  await panel.getByRole("button", { name: "枠内で決定（A）" }).click();
  await expect(panel.getByTestId("tilt-score")).toHaveText("1 / 10");
  await panel.getByRole("button", { name: "終了して保存" }).click();
  await expect(
    panel.getByText("動作CSVと条件JSONはHubに保存済みです。"),
  ).toBeVisible();
  const state = await (await request.get("/api/state")).json();
  const meta = await (
    await request.get(`/recordings/${state.recording.id}.json`)
  ).json();
  const csv = await (
    await request.get(`/recordings/${state.recording.id}.csv`)
  ).text();
  expect(meta.dataSource).toBe("SIMULATION");
  expect(meta.gameResult.dataSource).toBe("SIMULATION");
  expect(meta.gameResult.sessionId).toBe(state.recording.id);
  expect(meta.gameResult.successCount).toBe(1);
  expect(meta.gameResult.reason).toBe("manual");
  expect(meta.gameResult.settings.fullScaleDegrees).toBe(15);
  expect(meta.gameResult.settings.targetWidth).toBe("narrow");
  expect(meta.gameResult.settings.targetCount).toBe(10);
  expect(JSON.parse(meta.conditions).targets).toEqual(
    meta.gameResult.settings.targets,
  );
  expect(meta.gameResult.activeMs).toBeGreaterThan(0);
  expect(csv).toContain("tilt_hit:seq=");
  expect(csv).toContain("tilt_end:manual:h=1:m=0");
  expect(meta.events.some((e: any) => e.event.startsWith("tilt_start:"))).toBe(
    true,
  );
  await page.reload();
  await page.getByRole("button", { name: "ミニゲーム", exact: true }).click();
  await expect(panel.getByTestId("tilt-score")).toHaveText("1 / 10");
  await expect(
    panel.getByRole("button", { name: "ゲーム結果CSVを保存" }),
  ).toBeVisible();
});

test("difficulty settings drive geometry, lock throughout play, finish ten targets and persist independently of the last result", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const f = await fixture(page),
    { panel } = f;
  try {
    await panel.getByLabel("操作感度", { exact: true }).selectOption("10");
    await panel.getByLabel("目標枠の幅", { exact: true }).selectOption("wide");
    expect(
      Number(await panel.getByTestId("tilt-target").getAttribute("width")),
    ).toBeCloseTo(193.2);
    await panel
      .getByLabel("目標枠の幅", { exact: true })
      .selectOption("narrow");
    expect(
      Number(await panel.getByTestId("tilt-target").getAttribute("width")),
    ).toBeCloseTo(100.8);
    await panel.getByLabel("目標回数", { exact: true }).selectOption("10");
    await expect(panel.getByTestId("tilt-score")).toHaveText("0 / 10");
    const desktopStart = await panel
      .getByRole("button", { name: "中立を設定して開始" })
      .boundingBox();
    expect(desktopStart!.y + desktopStart!.height).toBeLessThanOrEqual(900);
    await page.screenshot({
      path: join(tmpdir(), "therabby-difficulty-desktop.png"),
    });
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileStart = await panel
      .getByRole("button", { name: "中立を設定して開始" })
      .boundingBox();
    expect(mobileStart!.y + mobileStart!.height).toBeLessThanOrEqual(844);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: join(tmpdir(), "therabby-difficulty-mobile.png"),
      fullPage: true,
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await panel.getByRole("button", { name: "中立を設定して開始" }).click();
    await expect(
      panel.getByRole("button", { name: "終了して保存" }),
    ).toBeVisible();
    for (const label of ["操作感度", "目標枠の幅", "目標回数"])
      await expect(panel.getByLabel(label, { exact: true })).toBeDisabled();
    await panel
      .getByRole("button", { name: "ゲームを一時停止", exact: true })
      .click();
    await expect(panel.getByLabel("目標回数", { exact: true })).toBeDisabled();
    await panel
      .getByRole("button", { name: "ゲームを再開", exact: true })
      .click();
    for (let hits = 1; hits <= 10; hits++) {
      await f.moveToTarget(10);
      await f.a();
      await expect(panel.getByTestId("tilt-score")).toHaveText(`${hits} / 10`);
    }
    await expect(
      panel.getByText("10個のターゲットをクリアしました！"),
    ).toBeVisible();
    await expect(
      panel.getByText("動作CSVと条件JSONはHubに保存済みです。"),
    ).toBeVisible();
    const start = JSON.parse(
      f.commands.find((c) => c.action === "record.start")!.args.conditions,
    );
    const end = f.commands.find((c) => c.action === "record.stop")!.args
      .gameResult;
    expect(end.settings.fullScaleDegrees).toBe(10);
    expect(end.settings.targetWidth).toBe("narrow");
    expect(end.settings.targetCount).toBe(10);
    expect(end.settings.targets).toHaveLength(10);
    for (const key of Object.keys(end.settings))
      expect(start[key]).toEqual(end.settings[key]);
    await page.reload();
    await page.getByRole("button", { name: "ミニゲーム", exact: true }).click();
    await expect(panel.getByLabel("操作感度", { exact: true })).toHaveValue(
      "10",
    );
    await expect(panel.getByLabel("目標枠の幅", { exact: true })).toHaveValue(
      "narrow",
    );
    await expect(panel.getByLabel("目標回数", { exact: true })).toHaveValue(
      "10",
    );
    await panel.getByLabel("操作感度", { exact: true }).selectOption("15");
    await panel.getByLabel("目標枠の幅", { exact: true }).selectOption("wide");
    await panel.getByLabel("目標回数", { exact: true }).selectOption("5");
    await expect(panel.getByTestId("tilt-result-settings")).toHaveText(
      "今回の設定：感度 10° / 枠 狭い / 目標 10回",
    );
    await expect(panel.getByTestId("tilt-score")).toHaveText("10 / 10");
    const downloading = page.waitForEvent("download");
    await panel.getByRole("button", { name: "ゲーム結果CSVを保存" }).click();
    const csv = readFileSync((await (await downloading).path())!, "utf8");
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toContain(
      '"full_scale_degrees","target_width","target_half_width","target_count"',
    );
    for (const line of lines.slice(1))
      expect(line.endsWith('"10","narrow","0.12","10"')).toBe(true);
    await page.reload();
    await page.getByRole("button", { name: "ミニゲーム", exact: true }).click();
    await expect(panel.getByLabel("操作感度", { exact: true })).toHaveValue(
      "15",
    );
    await expect(panel.getByLabel("目標枠の幅", { exact: true })).toHaveValue(
      "wide",
    );
    await expect(panel.getByLabel("目標回数", { exact: true })).toHaveValue(
      "5",
    );
    await expect(panel.getByTestId("tilt-score")).toHaveText("10 / 10");
    expect(f.errors).toEqual([]);
  } finally {
    f.close();
  }
});
