import { test, expect, type Page } from "@playwright/test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readFileSync } from "node:fs";
import {
  spatialProtocol,
  spatialTarget,
  zoneX,
  ZONES,
  spatialStats,
  type TennisAssessment,
  type TennisObservation,
} from "../../../shared/tennis-spatial.js";

const id = "22222222-2222-4222-8222-222222222222",
  previousId = "11111111-1111-4111-8111-111111111111";
function assessment(
  sessionId = id,
  startedAt = "2026-12-06T00:00:00Z",
): TennisAssessment {
  const protocol = spatialProtocol(123),
    trials: TennisObservation[] = [];
  for (let index = 1; index <= 18; index++) {
    const plan = spatialTarget(index, 123),
      x = zoneX(plan.zone),
      timeout = index === 9,
      date = new Date(Date.parse(startedAt) + index * 3000).toISOString();
    const answer =
      plan.probe && !timeout
        ? index === 6
          ? ZONES.find((z) => z !== plan.zone)!
          : plan.zone
        : null;
    trials.push({
      flight: {
        index,
        ...plan,
        startedMs: index * 2400,
        endedMs: index * 2400 + 1900,
        from: { x: 0, y: 1.8, z: -10 },
        to: { x, y: 1.8, z: 12.2 },
        landing: { x: x * 0.62, y: 0.13, z: 3.764 },
        flightMs: 1900,
        prediction: plan.probe
          ? timeout
            ? "timeout"
            : "answered"
          : "not_requested",
        answer,
        responseMs: answer ? 450 + index * 12 : null,
        promptMs: plan.probe ? index * 2400 + 855 : null,
        answerSequence: answer ? index * 100 : null,
        answerMethod: answer ? "screen" : null,
        result: index % 5 === 0 ? "missed" : "hit",
        exclusions: index === 15 ? ["paused_before_answer"] : [],
      },
      startedAt: date,
      promptAt: plan.probe ? date : null,
      answerAt: answer ? date : null,
      samples: [
        {
          activeMs: index * 2400,
          epochMs: Date.parse(date),
          sequence: index * 100,
          sensorTimestamp: Date.parse(date),
          phase: "incoming",
          x: 0.5,
          y: 0.3,
          wx: 0,
          wy: 1.8,
          wz: -10,
          width: 1280,
          height: 800,
          ballVisible: true,
          playerCues: !plan.probe,
          timingCues: false,
        },
      ],
      droppedSamples: 0,
      swings: [
        {
          sequence: index * 100 + 20,
          timestamp: Date.parse(date) + 1000,
          timingMs: -170 + index * 19,
          impulseG: 0.7 + index * 0.06,
          hit: index % 5 !== 0,
        },
      ],
      invalidFrames: 0,
      receivedFrames: 170,
      pauses: index === 15 ? 1 : 0,
    });
  }
  return {
    schemaVersion: 1,
    sessionId,
    dataSource: "SIMULATION",
    deviceId: "simulation-01",
    startedAt,
    endedAt: new Date(Date.parse(startedAt) + 60000).toISOString(),
    state: "complete",
    difficulty: "easy",
    protocol,
    context: {
      code: "AUTO-REPORT",
      hand: "right",
      posture: "seated",
      assistance: "independent",
    },
    trials,
    activeMs: 60000,
    clientReported: true,
  };
}
async function fixture(page: Page, records: TennisAssessment[]) {
  await page.route("**/api/tennis/sessions", (route) =>
    route.fulfill({
      json: records.map((a) => ({ ...a, trials: a.trials.length })),
    }),
  );
  await page.route("**/recordings/*-tennis.json", (route) => {
    const a = records.find((r) => route.request().url().includes(r.sessionId));
    return a
      ? route.fulfill({ json: a })
      : route.fulfill({ status: 404, body: "missing" });
  });
}
test("populated sheet keeps missing/incorrect/excluded counts distinct, charts both movement metrics and prints one-page data", async ({
  page,
}) => {
  const a = assessment(),
    b = assessment(previousId, "2026-12-05T00:00:00Z"),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await fixture(page, [a, b]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/tennis/report/?session=${id}`);
  await expect(page.locator("#sheet")).toBeVisible();
  await expect(page.locator(".stats")).toContainText("18");
  await expect(page.locator(".quality")).toContainText("集計除外1球");
  await expect(page.locator(".comparison")).toContainText("→ 今回");
  expect(await page.locator("svg circle").count()).toBe(36);
  const counts = await page.locator(".matrix tbody td").allTextContents(),
    stats = spatialStats(a.trials);
  expect(counts).toEqual(
    stats.flatMap((s) => [...s.choices, s.noResponse].map(String)),
  );
  await page.screenshot({
    path: join(tmpdir(), "therabby-therapist-sheet-populated.png"),
    fullPage: true,
  });
  await page.pdf({
    path: join(tmpdir(), "therabby-therapist-sheet-populated.pdf"),
    preferCSSPageSize: true,
    printBackground: true,
  });
  const waiting = page.waitForEvent("download");
  await page.locator("#trial-csv").click();
  const dl = await waiting,
    csv = readFileSync((await dl.path())!, "utf8");
  expect(csv).toContain("paused_before_answer");
  expect(csv).toContain('"timeout"');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await expect(page.locator(".source-badge")).toContainText("模擬データ");
  expect(errors).toEqual([]);
});
test("retro and mixed graphics are labelled and never compared with modern graphics", async ({
  page,
}) => {
  const a = assessment(),
    b = assessment(previousId, "2026-12-05T00:00:00Z");
  for (const t of a.trials) for (const s of t.samples) s.graphics = "retro";
  await fixture(page, [a, b]);
  await page.goto(`/tennis/report/?session=${id}`);
  await expect(page.locator(".session-meta")).toContainText("表示：レトロ");
  await expect(page.locator(".comparison")).toContainText(
    "比較できる前回記録がありません",
  );
  a.trials[0].samples[0].graphics = "modern";
  await page.reload();
  await expect(page.locator(".session-meta")).toContainText(
    "グラフィック途中切替",
  );
  await expect(page.locator(".comparison")).not.toContainText("→ 今回");
  // Switching away and back while paused may leave only one sampled style.
  a.trials[0].samples[0].graphics = "retro";
  a.trials[0].flight.exclusions.push("graphics_changed");
  await page.reload();
  await expect(page.locator(".session-meta")).toContainText(
    "グラフィック途中切替",
  );
  await expect(page.locator(".comparison")).not.toContainText("→ 今回");
});

test("advice conditions distinguish new normal play from legacy coaching and exclude paused mode switches", async ({
  page,
}) => {
  const a = assessment(),
    b = assessment(previousId, "2026-12-05T00:00:00Z");
  for (const t of a.trials) for (const s of t.samples) s.advice = false;
  await fixture(page, [a, b]);
  await page.goto(`/tennis/report/?session=${id}`);
  await expect(page.locator(".session-meta")).toContainText("助言：なし");
  await expect(page.locator(".comparison")).not.toContainText("→ 今回");
  for (const t of b.trials) for (const s of t.samples) s.advice = false;
  await page.reload();
  await expect(page.locator(".comparison")).toContainText("→ 今回");
  a.trials[0].flight.exclusions.push("advice_changed");
  await page.reload();
  await expect(page.locator(".session-meta")).toContainText("助言：途中切替");
  await expect(page.locator(".comparison")).not.toContainText("→ 今回");
  const waiting = page.waitForEvent("download");
  await page.locator("#trial-csv").click();
  const dl = await waiting,
    csv = readFileSync((await dl.path())!, "utf8");
  expect(csv).toContain("advice_mode");
  expect(csv).toContain('"mixed"');
  expect(csv).toContain('"off"');
});

test("the new miss presentation is not automatically compared with older presentation conditions", async ({
  page,
}) => {
  const a = assessment(),
    b = assessment(previousId, "2026-12-05T00:00:00Z");
  for (const t of a.trials)
    for (const s of t.samples) s.presentationVersion = 2;
  await fixture(page, [a, b]);
  await page.goto(`/tennis/report/?session=${id}`);
  await expect(page.locator(".session-meta")).toContainText("演出版 2");
  await expect(page.locator(".comparison")).not.toContainText("→ 今回");
  for (const t of b.trials)
    for (const s of t.samples) s.presentationVersion = 2;
  await page.reload();
  await expect(page.locator(".comparison")).toContainText("→ 今回");
});

test("default filter hides simulated records and changed conditions prevent previous-session comparison", async ({
  page,
}) => {
  const a = assessment(),
    b = assessment(previousId, "2026-12-05T00:00:00Z");
  b.context.hand = "left";
  await fixture(page, [a, b]);
  await page.goto("/tennis/report/");
  await expect(page.locator("#status")).toContainText(
    "実機の配球記録はまだありません",
  );
  await expect(page.locator("#sheet")).toBeHidden();
  await page.locator("#source-filter").selectOption("all");
  await expect(page.locator("#sheet")).toBeVisible();
  await expect(page.locator(".comparison")).toContainText(
    "比較できる前回記録がありません",
  );
  await page.locator("#source-filter").selectOption("LIVE");
  await expect(page.locator("#sheet")).toBeHidden();
});
