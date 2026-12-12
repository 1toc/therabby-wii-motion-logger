import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { emptyFrame, type HubState } from "../../../shared/types.js";
import {
  spatialTarget,
  type TennisAssessment,
} from "../../../shared/tennis-spatial.js";
async function fixture(page: Page, spatial = false, advice = true) {
  if (advice)
    await page.addInitScript(() =>
      localStorage.setItem("therabby.tennis.advice", "on"),
    );
  await page.addInitScript(
    (enabled) =>
      localStorage.setItem("therabby.tennis.spatial", enabled ? "on" : "off"),
    spatial,
  );
  const frame = emptyFrame("LIVE", "tennis-ui-fixture");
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
  const state: HubState = {
    mode: "LIVE",
    connected: true,
    device: {
      id: frame.deviceId,
      path: frame.deviceId,
      name: "Tennis test controller",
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
  const commands: any[] = [],
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  let send = () => {},
    flowing = true;
  const timers: ReturnType<typeof setInterval>[] = [];
  await page.routeWebSocket("**/ws", (ws) => {
    send = () => {
      if (!flowing) return;
      frame.timestamp = Date.now();
      frame.sequence++;
      frame.acceleration.timestamp = frame.timestamp;
      ws.send(JSON.stringify({ type: "state", state }));
      ws.send(JSON.stringify({ type: "frame", frame }));
    };
    ws.onMessage((bytes) => {
      const m = JSON.parse(String(bytes));
      commands.push(m);
      if (m.action === "record.start")
        state.recording = {
          ...state.recording,
          id: "12345678-1234-4234-8234-123456789abc",
          state: "recording",
          note: m.args.note,
          conditions: m.args.conditions,
        };
      if (m.action === "record.stop") state.recording.state = "stopped";
      if (m.action === "record.resume") state.recording.state = "recording";
      if (m.action === "discover") {
        ws.send(
          JSON.stringify({
            type: "result",
            id: m.id,
            ok: true,
            result: [state.device],
          }),
        );
        return;
      }
      send();
      ws.send(
        JSON.stringify({ type: "result", id: m.id, ok: true, result: state }),
      );
    });
    send();
    const timer = setInterval(send, 10);
    timers.push(timer);
    ws.onClose(() => clearInterval(timer));
  });
  await page.goto("/tennis/");
  await expect(page).toHaveTitle("Therabby Tennis");
  await expect(page.locator("#start-live")).toBeEnabled({ timeout: 15000 });
  return {
    frame,
    state,
    commands,
    errors,
    send,
    flow: (v: boolean) => {
      flowing = v;
    },
    close: () => timers.forEach((t) => clearInterval(t)),
    pulse: async () => {
      frame.acceleration.x = 2.3;
      frame.acceleration.z = 1.25;
      send();
      await page.waitForTimeout(100);
      frame.acceleration.x = 0;
      frame.acceleration.z = 1;
      send();
    },
  };
}
// Read the WebGL image itself: locator screenshots also include overlaid DOM
// buttons, whose disabled state changes while the controller settles on pause.
async function courtPixels(page: Page) {
  return page.locator("#court canvas:not(.retro-court)").evaluate(
    (canvas) =>
      new Promise<{ hash: number; nonzero: boolean }>((resolve) => {
        requestAnimationFrame(() => {
          const gl = (canvas as HTMLCanvasElement).getContext("webgl2")!;
          const pixels = new Uint8Array(
            gl.drawingBufferWidth * gl.drawingBufferHeight * 4,
          );
          gl.readPixels(
            0,
            0,
            gl.drawingBufferWidth,
            gl.drawingBufferHeight,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            pixels,
          );
          let hash = 2166136261,
            nonzero = false;
          for (const byte of pixels) {
            hash = Math.imul(hash ^ byte, 16777619);
            nonzero ||= byte !== 0;
          }
          resolve({ hash: hash >>> 0, nonzero });
        });
      }),
  );
}
async function audioProbe(page: Page) {
  await page.addInitScript(() => {
    (window as any).tennisSoundStarts = 0;
    (window as any).tennisSoundFrequencies = [];
    const original = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () {
      const oscillator = original.call(this),
        start = oscillator.start.bind(oscillator);
      const setFrequency = oscillator.frequency.setValueAtTime.bind(
        oscillator.frequency,
      );
      let frequency = 440;
      oscillator.frequency.setValueAtTime = (value, time) => {
        frequency = value;
        return setFrequency(value, time);
      };
      oscillator.start = (when?: number) => {
        (window as any).tennisSoundStarts++;
        (window as any).tennisSoundFrequencies.push(frequency);
        start(when);
      };
      return oscillator;
    };
  });
}

test("player miss keeps the ball through two bounces, pauses the whole scene, then scores without advice", async ({
  page,
}) => {
  await audioProbe(page);
  const f = await fixture(page, false, false);
  try {
    await page.locator("#start-live").click();
    await expect
      .poll(() => page.locator("#tennis-app").getAttribute("data-phase"), {
        intervals: [20],
        timeout: 7000,
      })
      .toBe("miss");
    await expect(page.locator("#com")).toHaveText("0");
    await page.waitForTimeout(350);
    await page.locator("#pause").click();
    await expect(page.locator("#tennis-app")).toHaveAttribute(
      "data-phase",
      "paused",
    );
    await page.screenshot({
      path: join(tmpdir(), "therabby-player-miss-modern.png"),
    });
    const before = await courtPixels(page);
    expect(before.nonzero).toBe(true);
    await page.waitForTimeout(300);
    expect(await courtPixels(page)).toEqual(before);
    await page.locator("#graphics-retro").click();
    await page.screenshot({
      path: join(tmpdir(), "therabby-player-miss-retro.png"),
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: join(tmpdir(), "therabby-player-miss-mobile.png"),
    });
    await page.locator("#pause").click();
    await expect(page.locator("#com")).toHaveText("15", { timeout: 3000 });
    const markers = f.commands
      .filter((c) => c.action === "marker")
      .map((c) => c.args.text as string);
    const bounces = markers.flatMap((text, i) =>
      text.startsWith("tennis_bounce:") ? [i] : [],
    );
    expect(bounces).toHaveLength(2);
    expect(
      await page.evaluate(
        () =>
          (window as any).tennisSoundFrequencies.filter(
            (n: number) => n === 210,
          ).length,
      ),
    ).toBe(2);
    expect(
      markers.findIndex((text) => text.startsWith("tennis_point:")),
    ).toBeGreaterThan(bounces[1]);
    expect(
      markers.some(
        (text) =>
          text.startsWith("tennis_miss_start:") &&
          text.includes("receiver=player"),
      ),
    ).toBe(true);
    await expect(page.locator("#shot-feedback")).toBeHidden();
    expect(await page.locator("#feedback").innerText()).toBe("");
    await page.locator("#finish").click();
    await expect(page.locator("#save-status")).toHaveText(
      "動作CSVと条件JSONは保存済みです。",
    );
    expect(f.errors).toEqual([]);
  } finally {
    f.close();
  }
});

test("opponent miss follows the ball behind COM before awarding the player's point", async ({
  page,
}) => {
  const f = await fixture(page);
  try {
    await page.locator("#start-live").click();
    for (let hit = 1; hit <= 2; hit++) {
      await expect
        .poll(() => page.locator("#ball-guide.ready").isVisible(), {
          intervals: [25],
          timeout: 8000,
        })
        .toBe(true);
      await f.pulse();
      await expect(page.locator("#tennis-app")).toHaveAttribute(
        "data-hits",
        String(hit),
      );
      await expect
        .poll(() => page.locator("#tennis-app").getAttribute("data-phase"), {
          intervals: [25],
        })
        .toBe("outgoing");
    }
    await expect
      .poll(() => page.locator("#tennis-app").getAttribute("data-phase"), {
        intervals: [20],
        timeout: 3000,
      })
      .toBe("miss");
    await expect(page.locator("#you")).toHaveText("0");
    await page.waitForTimeout(500);
    await page.locator("#pause").click();
    await page.screenshot({
      path: join(tmpdir(), "therabby-opponent-miss-modern.png"),
    });
    await page.locator("#graphics-retro").click();
    await page.screenshot({
      path: join(tmpdir(), "therabby-opponent-miss-retro.png"),
    });
    await page.locator("#pause").click();
    await expect(page.locator("#you")).toHaveText("15", { timeout: 3000 });
    const markers = f.commands
      .filter((c) => c.action === "marker")
      .map((c) => c.args.text as string);
    expect(
      markers.filter(
        (text) =>
          text.startsWith("tennis_bounce:") &&
          text.includes("receiver=opponent"),
      ),
    ).toHaveLength(2);
    await page.locator("#finish").click();
    await expect(page.locator("#save-status")).toHaveText(
      "動作CSVと条件JSONは保存済みです。",
    );
    expect(f.errors).toEqual([]);
  } finally {
    f.close();
  }
});

test("normal play defaults to no coaching, still accepts swings, and advice can be enabled independently", async ({
  page,
}) => {
  test.setTimeout(30000);
  const f = await fixture(page, false, false);
  try {
    await expect(page.locator("#start-advice")).not.toBeChecked();
    await page.locator("#start-live").click();
    await expect
      .poll(() => page.locator("#tennis-app").getAttribute("data-phase"), {
        intervals: [25],
        timeout: 6000,
      })
      .toBe("incoming");
    const began = Date.now();
    await f.pulse(); // Early air swing is recorded, without a visible annotation.
    await expect(page.locator("#cue")).toBeHidden();
    await expect(page.locator("#ball-guide")).toBeHidden();
    await expect(page.locator("#shot-feedback")).toBeHidden();
    await page.waitForTimeout(Math.max(0, 1600 - (Date.now() - began)));
    await f.pulse();
    await expect(page.locator("#tennis-app")).toHaveAttribute("data-hits", "1");
    await expect
      .poll(() => page.locator("#tennis-app").getAttribute("data-phase"), {
        intervals: [25],
      })
      .toBe("outgoing");
    expect(await page.locator("#tennis-app").innerText()).not.toMatch(
      /もうすぐ|いま振る|空振り|返球成功|ぴったり/,
    );
    await page.screenshot({
      path: join(tmpdir(), "therabby-no-advice-desktop.png"),
    });
    await expect
      .poll(() => page.locator("#tennis-app").getAttribute("data-phase"), {
        intervals: [25],
      })
      .toBe("incoming");
    await page.locator("#settings-button").click();
    await page.locator("#advice").check();
    await page.locator('#settings button[value="close"]').click();
    await page.locator("#pause").click();
    await expect
      .poll(() => page.locator("#ball-guide.ready").isVisible(), {
        intervals: [30],
        timeout: 5000,
      })
      .toBe(true);
    await f.pulse();
    await expect(page.locator("#shot-feedback")).toBeVisible();
    await page.screenshot({
      path: join(tmpdir(), "therabby-advice-desktop.png"),
    });
    await page.locator("#settings-button").click();
    await page.locator("#advice").uncheck();
    await page.locator('#settings button[value="close"]').click();
    await expect(page.locator("#cue")).toBeVisible(); // Pause/resume status remains available.
    await expect(page.locator("#cue")).toContainText("再開");
    await page.locator("#pause").click();
    await expect(page.locator("#cue")).toBeHidden();
    await expect(page.locator("#shot-feedback")).toBeHidden();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#graphics-retro").click();
    await expect(page.locator("#ball-guide")).toBeHidden();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: join(tmpdir(), "therabby-no-advice-mobile.png"),
    });
    await page.locator("#finish").click();
    await expect(page.locator("#save-status")).toHaveText(
      "動作CSVと条件JSONは保存済みです。",
    );
    const samples = f.commands
      .filter((c) => c.action === "tennis.trial")
      .flatMap((c) => c.args.observation.samples);
    expect(samples.some((s) => s.advice === false)).toBe(true);
    expect(samples.some((s) => s.advice === true)).toBe(true);
    expect(
      samples.filter((s) => s.advice === false).every((s) => !s.timingCues),
    ).toBe(true);
    expect(
      JSON.parse(
        f.commands.find((c) => c.action === "record.start").args.conditions,
      ).advice,
    ).toBe(false);
    expect(
      f.commands.some(
        (c) =>
          c.action === "marker" && c.args.text.startsWith("tennis_advice:on:"),
      ),
    ).toBe(true);
    await page.reload();
    await expect(page.locator("#start-advice")).not.toBeChecked();
    await page.locator("#start-advice").check();
    await page.reload();
    await expect(page.locator("#start-advice")).toBeChecked();
    expect(f.errors).toEqual([]);
  } finally {
    f.close();
  }
});

test("all graphics modes can be compared during a paused match without changing score or session, and survive reload", async ({
  page,
}) => {
  const f = await fixture(page);
  try {
    await page.locator("#graphics-retro").click();
    await expect(page.locator("#tennis-app")).toHaveAttribute(
      "data-graphics",
      "retro",
    );
    await expect(page.locator(".retro-court")).toBeVisible();
    expect(
      await page.locator(".retro-court").evaluate((canvas) => {
        const c = canvas as HTMLCanvasElement;
        const data = c
          .getContext("2d")!
          .getImageData(0, 0, c.width, c.height).data;
        const colors = new Set<number>();
        for (let i = 0; i < data.length; i += 4)
          colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
        return {
          height: c.height,
          colors: colors.size > 6 && colors.size <= 16,
          clay: colors.has(0xc87838),
          scaling: getComputedStyle(c).imageRendering,
        };
      }),
    ).toEqual({ height: 240, colors: true, clay: true, scaling: "pixelated" });
    await expect(page.locator("#court canvas:not(.retro-court)")).toBeHidden();
    await page.reload();
    await expect(page.locator("#graphics-retro")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.locator("#start-live").click();
    await expect(page.locator("#cue")).toHaveText("いま振る！", {
      timeout: 8000,
    });
    await page.locator("#pause").click();
    await expect(page.locator("#tennis-app")).toHaveAttribute(
      "data-phase",
      "paused",
    );
    const score = await page.locator(".scoreboard").innerText();
    await page.screenshot({
      path: join(tmpdir(), "therabby-retro-desktop.png"),
    });
    await page.locator("#graphics-modern").click();
    await expect(page.locator("#court canvas:not(.retro-court)")).toBeVisible();
    await expect(page.locator(".retro-court")).toBeHidden();
    await page.screenshot({
      path: join(tmpdir(), "therabby-retro-comparison-modern.png"),
    });
    await page.locator("#graphics-high").click();
    await expect(page.locator("#graphics-high")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.screenshot({
      path: join(tmpdir(), "therabby-tennis-high-desktop.png"),
    });
    expect((await courtPixels(page)).nonzero).toBe(true);
    expect(
      await page
        .locator("#court canvas:not(.retro-court)")
        .evaluate((element) => {
          const canvas = element as HTMLCanvasElement;
          return canvas.width > canvas.clientWidth;
        }),
    ).toBe(true);
    await page.locator("#graphics-retro").click();
    await expect(page.locator("#tennis-app")).toHaveAttribute(
      "data-phase",
      "paused",
    );
    expect(await page.locator(".scoreboard").innerText()).toBe(score);
    expect(f.commands.filter((c) => c.action === "record.start")).toHaveLength(
      1,
    );
    expect(
      JSON.parse(
        f.commands.find((c) => c.action === "record.start").args.conditions,
      ).graphics,
    ).toBe("retro");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const controls = await page.locator(".header-tools").boundingBox();
    expect(controls!.x).toBeGreaterThanOrEqual(0);
    expect(controls!.x + controls!.width).toBeLessThanOrEqual(390);
    await page.screenshot({
      path: join(tmpdir(), "therabby-retro-mobile.png"),
    });
    await page.locator("#graphics-high").click();
    const highControls = await page.locator(".header-tools").boundingBox();
    expect(highControls!.x).toBeGreaterThanOrEqual(0);
    expect(highControls!.x + highControls!.width).toBeLessThanOrEqual(390);
    await page.screenshot({
      path: join(tmpdir(), "therabby-tennis-high-mobile.png"),
    });
    await page.locator("#finish").click();
    await expect(page.locator("#save-status")).toHaveText(
      "動作CSVと条件JSONは保存済みです。",
    );
    expect(
      f.commands.some(
        (c) =>
          c.action === "marker" &&
          c.args.text.startsWith("tennis_graphics:modern:"),
      ),
    ).toBe(true);
    expect(f.errors).toEqual([]);
    await page.reload();
    await expect(page.locator("#graphics-high")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  } finally {
    f.close();
  }
});

test("tennis concept layout, mobile sizing, LIVE swing hit, timeout pause/resume, and correlated save", async ({
  page,
}) => {
  test.setTimeout(45000);
  await page.setViewportSize({ width: 1536, height: 1024 });
  const f = await fixture(page);
  try {
    await page.screenshot({
      path: join(tmpdir(), "therabby-tennis-desktop.png"),
    });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const button = await page.locator("#start-demo").boundingBox();
    expect(button!.y + button!.height).toBeLessThan(844);
    await page.screenshot({
      path: join(tmpdir(), "therabby-tennis-mobile.png"),
    });
    await page.setViewportSize({ width: 1536, height: 1024 });
    await page.locator("#start-live").click();
    await expect(page.locator("#cue")).toHaveText("いま振る！", {
      timeout: 8000,
    });
    await f.pulse();
    await expect(page.locator("#tennis-app")).toHaveAttribute("data-hits", "1");
    await page.keyboard.press("Space");
    expect(f.commands.some((c) => c.action === "simulation.swing")).toBe(false);
    await page.screenshot({
      path: join(tmpdir(), "therabby-tennis-playing.png"),
    });
    f.flow(false);
    await expect(page.locator("#pause")).toHaveText("再開");
    await expect(page.locator("#pause")).toBeDisabled();
    await page.locator("#settings-button").click();
    await expect(page.locator("#connect")).toBeEnabled();
    await page.locator("#connect").click();
    expect(f.commands.find((c) => c.action === "connect").args.path).toBe(
      "tennis-ui-fixture",
    );
    await page.locator('#settings button[value="close"]').click();
    f.flow(true);
    f.send();
    await expect(page.locator("#pause")).toBeEnabled();
    await page.locator("#pause").click();
    await expect(page.locator("#pause")).toHaveText("一時停止");
    await page.locator("#finish").click();
    await expect(page.locator("#save-status")).toHaveText(
      "動作CSVと条件JSONは保存済みです。",
    );
    const stop = f.commands.find((c) => c.action === "record.stop");
    expect(stop.args.gameResult.game).toBe("swing-tennis");
    expect(stop.args.gameResult.hitCount).toBe(1);
    expect(stop.args.gameResult.shots).toBeUndefined();
    const downloading = page.waitForEvent("download");
    await page.locator("#result-csv").click();
    const dl = await downloading;
    const csv = readFileSync((await dl.path())!, "utf8");
    expect(csv).toContain('"LIVE","swing"');
    expect(dl.suggestedFilename()).toContain("-tennis.csv");
    expect(f.errors).toEqual([]);
  } finally {
    f.close();
  }
});
test("other recordings are protected; missed balls finish a complete COM game and save its result", async ({
  page,
}) => {
  test.setTimeout(45000);
  const f = await fixture(page);
  try {
    f.state.recording.state = "recording";
    f.state.recording.id = "other-session";
    f.send();
    await expect(page.locator("#start-live")).toBeDisabled();
    await expect(page.locator("#start-demo")).toBeDisabled();
    await page.locator("#settings-button").click();
    await expect(page.locator("#connect")).toBeDisabled();
    await expect(page.locator("#disconnect")).toBeDisabled();
    await page.locator('#settings button[value="close"]').click();
    f.state.recording.state = "stopped";
    f.send();
    await page.locator("#start-live").click();
    await expect(page.locator("#result-title")).toHaveText("COM WIN", {
      timeout: 25000,
    });
    await expect(page.locator("#save-status")).toHaveText(
      "動作CSVと条件JSONは保存済みです。",
    );
    const r = f.commands.find((c) => c.action === "record.stop").args
      .gameResult;
    expect(r.reason).toBe("completed");
    expect(r.com).toBe(4);
    expect(r.you).toBe(0);
    expect(r.winner).toBe("COM");
    expect(f.errors).toEqual([]);
  } finally {
    f.close();
  }
});
test("real Hub demo swing creates raw acceleration and a tennis result", async ({
  page,
  request,
}) => {
  test.setTimeout(45000);
  await page.addInitScript(() =>
    localStorage.setItem("therabby.tennis.advice", "on"),
  );
  await page.goto("/tennis/");
  await expect(page.locator("#start-demo")).toBeEnabled({ timeout: 15000 });
  await page.locator("#start-demo").click();
  await expect(page.locator("#cue")).toHaveText("いま振る！", {
    timeout: 10000,
  });
  await page.keyboard.press("Space");
  await expect(page.locator("#tennis-app")).toHaveAttribute("data-hits", "1");
  await page.locator("#finish").click();
  await expect(page.locator("#save-status")).toHaveText(
    "動作CSVと条件JSONは保存済みです。",
  );
  const state = await (await request.get("/api/state")).json();
  const meta = await (
    await request.get(`/recordings/${state.recording.id}.json`)
  ).json();
  const csv = await (
    await request.get(`/recordings/${state.recording.id}.csv`)
  ).text();
  expect(meta.dataSource).toBe("SIMULATION");
  expect(meta.gameResult.game).toBe("swing-tennis");
  expect(meta.gameResult.hitCount).toBe(1);
  expect(csv).toContain("tennis_hit:seq=");
  expect(meta.gameResult.clientReported).toBe(true);
});

test("ball-side timing cue, contact sound and feedback, mute, and reduced-motion mobile layout", async ({
  page,
}) => {
  test.setTimeout(45000);
  await audioProbe(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  const f = await fixture(page);
  try {
    expect(await page.evaluate(() => (window as any).tennisSoundStarts)).toBe(
      0,
    );
    await page.locator("#start-live").click();
    await expect
      .poll(() => page.locator("#ball-guide.ready").isVisible(), {
        intervals: [30],
        timeout: 10000,
      })
      .toBe(true);
    await expect(page.locator(".timing-prompt")).toHaveText("いま振る！");
    expect(
      await page.evaluate(() =>
        (window as any).tennisSoundFrequencies.every((n: number) => n === 210),
      ),
    ).toBe(true);
    const previousSounds = await page.evaluate(
      () => (window as any).tennisSoundStarts,
    );
    await f.pulse();
    await expect(page.locator("#shot-feedback")).toBeVisible();
    await expect(page.locator("#shot-label")).toHaveText(
      /早め！|ぴったり！|遅め！/,
    );
    await expect(page.locator("#shot-detail")).toHaveText("返球成功");
    expect(await page.evaluate(() => (window as any).tennisSoundStarts)).toBe(
      previousSounds + 1,
    );
    await expect
      .poll(
        () =>
          f.commands.filter(
            (c) =>
              c.action === "marker" &&
              c.args.text.startsWith("tennis_contact:"),
          ).length,
      )
      .toBe(1);
    const hit = f.commands.find((c) => c.args?.text?.startsWith("tennis_hit:"))
      .args.text;
    const contact = f.commands.find((c) =>
      c.args?.text?.startsWith("tennis_contact:"),
    ).args.text;
    expect(contact.match(/seq=(\d+)/)![1]).toBe(hit.match(/seq=(\d+)/)![1]);
    expect(Number(contact.match(/ms=(\d+)/)![1])).toBeGreaterThanOrEqual(
      Number(hit.match(/ms=(\d+)/)![1]),
    );
    await page.screenshot({
      path: join(tmpdir(), "therabby-tennis-feedback-desktop.png"),
    });
    await page.locator("#settings-button").click();
    await expect(page.locator("#shot-feedback")).toBeHidden();
    await page.locator("#sound").uncheck();
    expect(
      await page.evaluate(() => localStorage.getItem("therabby.tennis.sound")),
    ).toBe("off");
    const notes = await page.evaluate(() => (window as any).tennisSoundStarts);
    await page.locator('#settings button[value="close"]').click();
    await page.locator("#pause").click();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() => page.locator("#ball-guide.ready").isVisible(), {
        intervals: [30],
        timeout: 10000,
      })
      .toBe(true);
    const ring = await page.locator(".timing-ring").boundingBox();
    expect(ring!.width).toBe(64);
    const prompt = await page.locator(".timing-prompt").boundingBox();
    expect(prompt!.x).toBeGreaterThanOrEqual(0);
    expect(prompt!.x + prompt!.width).toBeLessThanOrEqual(390);
    await page.screenshot({
      path: join(tmpdir(), "therabby-tennis-timing-mobile.png"),
    });
    await f.pulse();
    await expect(page.locator("#tennis-app")).toHaveAttribute("data-hits", "2");
    await expect(page.locator("#shot-detail")).toHaveText("返球成功");
    expect(await page.evaluate(() => (window as any).tennisSoundStarts)).toBe(
      notes,
    );
    await page.locator("#finish").click();
    await expect(page.locator("#save-status")).toHaveText(
      "動作CSVと条件JSONは保存済みです。",
    );
    expect(f.errors).toEqual([]);
  } finally {
    f.close();
  }
});

test("unavailable browser audio does not prevent contact feedback or a saved match", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, "AudioContext", { value: undefined }),
  );
  const f = await fixture(page);
  try {
    await page.locator("#settings-button").click();
    await expect(page.locator("#sound")).toBeDisabled();
    await expect(page.locator("#sound-note")).toContainText(
      "表示だけで遊べます",
    );
    await page.locator('#settings button[value="close"]').click();
    await page.locator("#start-live").click();
    await expect(page.locator("#ball-guide.ready")).toBeVisible({
      timeout: 10000,
    });
    await f.pulse();
    await expect(page.locator("#shot-feedback")).toBeVisible();
    await expect(page.locator("#shot-detail")).toHaveText("返球成功");
    await page.locator("#finish").click();
    await expect(page.locator("#save-status")).toHaveText(
      "動作CSVと条件JSONは保存済みです。",
    );
    expect(f.errors).toEqual([]);
  } finally {
    f.close();
  }
});

test("real Hub spatial game saves balanced trials before match end and exports a therapist sheet, CSV and printable PDF", async ({
  page,
  request,
}) => {
  test.setTimeout(90000);
  await page.addInitScript(() => {
    localStorage.setItem("therabby.tennis.spatial", "on");
    localStorage.setItem("therabby.tennis.sound", "off");
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/tennis/");
  await page.locator("#mode-prediction").click();
  await page.locator("#settings-button").click();
  await page
    .locator("#record-conditions")
    .evaluate((d: HTMLDetailsElement) => (d.open = true));
  await page.locator("#record-code").fill("AUTO-SPATIAL");
  await page.locator("#record-hand").selectOption("right");
  await page.locator("#record-posture").selectOption("seated");
  await page.locator("#record-assistance").selectOption("independent");
  await page.locator('#settings button[value="close"]').click();
  await page.locator("#start-demo").click();
  await expect(page.locator("#prediction")).toBeVisible({ timeout: 22000 });
  await expect(page.locator("#ball-guide")).toBeHidden();
  await expect(page.locator("#shot-feedback")).toBeHidden();
  const state = await (await request.get("/api/state")).json(),
    id = state.recording.id;
  const during = (await (
    await request.get(`/recordings/${id}-tennis.json`)
  ).json()) as TennisAssessment;
  expect(during.state).toBe("recording");
  expect(during.trials.length).toBe(2);
  expect(new Set(during.trials.map((t) => t.flight.zone)).size).toBe(2);
  await page.screenshot({
    path: join(tmpdir(), "therabby-spatial-question.png"),
  });
  const correct = spatialTarget(3, during.protocol.seed).zone;
  await page.locator(`[data-zone="${correct}"]`).click();
  await expect(page.locator("#prediction")).toBeHidden();
  await expect(page.locator("#result-title")).toHaveText("COM WIN", {
    timeout: 24000,
  });
  await expect(page.locator("#save-status")).toHaveText(
    "動作CSVと条件JSONは保存済みです。",
  );
  const data = (await (
    await request.get(`/recordings/${id}-tennis.json`)
  ).json()) as TennisAssessment;
  expect(data.state).toBe("complete");
  expect(data.trials.length).toBe(4);
  expect(data.trials[2].flight.answer).toBe(correct);
  expect(data.trials[2].flight.exclusions).toEqual([]);
  expect(
    data.trials[2].samples.some(
      (s) =>
        s.phase === "predicting" &&
        !s.ballVisible &&
        !s.playerCues &&
        !s.timingCues,
    ),
  ).toBe(true);
  expect(data.dataSource).toBe("SIMULATION");
  expect(data.trials[2].flight.responseMs).toBeGreaterThan(0);
  expect(
    JSON.stringify({
      action: "tennis.trial",
      args: { sessionId: id, observation: data.trials[2] },
    }).length,
  ).toBeLessThan(16384);
  await page.goto(`/tennis/report/?session=${id}`);
  await expect(page).toHaveTitle("Therabby Tennis — 記録シート");
  await expect(page.locator("#sheet")).toBeVisible();
  await expect(page.locator(".source-badge")).toContainText("模擬データ");
  await expect(page.locator(".session-meta")).toContainText("AUTO-SPATIAL");
  await expect(page.locator(".stats")).toContainText("保存済み配球");
  expect(await page.locator(".matrix tbody td").allTextContents()).toContain(
    "1",
  );
  await page.locator("#therapist-note").fill("試験入力の確認。<所見欄>");
  let waiting = page.waitForEvent("download");
  await page.locator("#trial-csv").click();
  let dl = await waiting;
  const csv = readFileSync((await dl.path())!, "utf8");
  expect(csv).toContain(id);
  expect(csv).toContain("response_ms");
  expect(csv).toContain("SIMULATION");
  waiting = page.waitForEvent("download");
  await page.locator("#screen-csv").click();
  dl = await waiting;
  expect(readFileSync((await dl.path())!, "utf8")).toContain(
    "screen_x_normalized",
  );
  waiting = page.waitForEvent("download");
  await page.locator("#sheet-html").click();
  dl = await waiting;
  const html = readFileSync((await dl.path())!, "utf8");
  expect(html).toContain("&lt;所見欄&gt;");
  expect(html).toContain("<svg");
  expect(html).not.toContain("<script");
  await page.screenshot({
    path: join(tmpdir(), "therabby-spatial-report-desktop.png"),
    fullPage: true,
  });
  await page.pdf({
    path: join(tmpdir(), "therabby-spatial-report.pdf"),
    preferCSSPageSize: true,
    printBackground: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: join(tmpdir(), "therabby-spatial-report-mobile.png"),
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test("real Hub high graphics rally keeps hit detection and records graphics switches in JSON, CSV and therapist sheet", async ({
  page,
  request,
}) => {
  test.setTimeout(30000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  try {
    await page.addInitScript(() =>
      localStorage.setItem("therabby.tennis.sound", "off"),
    );
    await page.goto("/tennis/");
    await page.locator("#graphics-high").click();
    await page.locator("#start-advice").check();
    await page.locator("#start-demo").click();
    await expect(page.locator("#tennis-app")).toHaveAttribute(
      "data-phase",
      "incoming",
      { timeout: 6000 },
    );
    await page.locator("#graphics-modern").click();
    await page.waitForTimeout(150);
    await page.locator("#graphics-high").click();
    await expect
      .poll(() => page.locator("#cue").textContent(), {
        timeout: 6000,
        intervals: [40],
      })
      .toBe("いま振る！");
    await page.keyboard.press("Space");
    await expect(page.locator("#tennis-app")).toHaveAttribute("data-hits", "1");
    await expect(page.locator("#tennis-app")).toHaveAttribute(
      "data-phase",
      "outgoing",
    );
    await page.locator("#finish").click();
    await expect(page.locator("#save-status")).toHaveText(
      "動作CSVと条件JSONは保存済みです。",
    );
    const state = await (await request.get("/api/state")).json(),
      id = state.recording.id;
    const data = (await (
      await request.get(`/recordings/${id}-tennis.json`)
    ).json()) as TennisAssessment;
    const modes = new Set(
      data.trials.flatMap((t) => t.samples.map((s) => s.graphics)),
    );
    expect([...modes].sort()).toEqual(["high", "modern"]);
    expect(
      data.trials.some((t) => t.flight.exclusions.includes("graphics_changed")),
    ).toBe(true);
    const raw = await (await request.get(`/recordings/${id}.csv`)).text();
    expect(raw).toContain("tennis_graphics:high:");
    expect(raw).toContain("tennis_graphics:modern:");
    const meta = await (await request.get(`/recordings/${id}.json`)).json();
    expect(JSON.parse(meta.conditions).graphics).toBe("high");
    await page.goto(`/tennis/report/?session=${id}`);
    await expect(page.locator(".session-meta")).toContainText(
      "グラフィック途中切替",
    );
    const waiting = page.waitForEvent("download");
    await page.locator("#screen-csv").click();
    const download = await waiting,
      csv = readFileSync((await download.path())!, "utf8");
    expect(csv).toContain("graphics_mode");
    expect(csv).toContain('"high"');
    expect(csv).toContain('"modern"');
    expect(errors).toEqual([]);
  } finally {
    // Keep a failed assertion from leaving this test's recording active.
    if (await page.locator("#finish").isVisible()) {
      await page.locator("#finish").click();
      await expect(page.locator("#save-status")).toHaveText(
        "動作CSVと条件JSONは保存済みです。",
      );
    }
  }
});

test("normal tennis ignores legacy prediction preference, finishes uninterrupted, saves its sheet and resets mode on reload", async ({
  page,
  request,
}) => {
  test.setTimeout(45000);
  await page.addInitScript(() => {
    localStorage.setItem("therabby.tennis.spatial", "on");
    localStorage.setItem("therabby.tennis.sound", "off");
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/tennis/");
  await expect(page.locator("#mode-rally")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator("#mode-prediction")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await page.screenshot({
    path: join(tmpdir(), "therabby-tennis-mode-picker.png"),
  });
  await page.locator("#start-demo").click();
  await expect(page.locator("#result-title")).toHaveText("COM WIN", {
    timeout: 30000,
  });
  await expect(page.locator("#save-status")).toHaveText(
    "動作CSVと条件JSONは保存済みです。",
  );
  const state = await (await request.get("/api/state")).json(),
    id = state.recording.id;
  const a = (await (
    await request.get(`/recordings/${id}-tennis.json`)
  ).json()) as TennisAssessment;
  expect(a.state).toBe("complete");
  expect(
    a.trials.every((t) => t.samples.every((s) => s.presentationVersion === 2)),
  ).toBe(true);
  const rawMotion = await (await request.get(`/recordings/${id}.csv`)).text();
  expect(
    rawMotion
      .split(/\r?\n/)
      .filter((line) => line.includes("tennis_miss_start:")),
  ).toHaveLength(4);
  expect(
    rawMotion.split(/\r?\n/).filter((line) => line.includes("tennis_bounce:")),
  ).toHaveLength(8);
  expect(
    a.trials.every((t) =>
      t.samples.every((s) => s.advice === false && s.timingCues === false),
    ),
  ).toBe(true);
  expect(a.protocol.mode).toBe("rally");
  expect(a.protocol.probeEvery).toBe(0);
  expect(a.trials).toHaveLength(4);
  expect(
    a.trials.every(
      (t) => !t.flight.probe && t.flight.prediction === "not_requested",
    ),
  ).toBe(true);
  await expect(page.locator("#report-link")).toBeVisible();
  await page.goto(`/tennis/report/?session=${id}`);
  await expect(page.locator("#sheet h1")).toHaveText("テニス・動作記録シート");
  await expect(page.locator(".session-meta")).toContainText("助言：なし");
  await expect(page.locator(".stats")).toContainText("返球／完了配球");
  await expect(page.locator(".quality")).toContainText("予想質問なし");
  await expect(page.locator(".quality")).not.toContainText("回答入力");
  await expect(page.locator(".report-grid")).not.toContainText(
    "どこを選んだか",
  );
  await page.screenshot({
    path: join(tmpdir(), "therabby-normal-tennis-sheet.png"),
    fullPage: true,
  });
  await page.goto("/tennis/");
  await page.locator("#mode-prediction").click();
  await expect(page.locator("#mode-title")).toHaveText("コース予想");
  await page.reload();
  await expect(page.locator("#mode-rally")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: join(tmpdir(), "therabby-tennis-mode-picker-mobile.png"),
  });
});
