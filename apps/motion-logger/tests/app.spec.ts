import { test, expect } from "@playwright/test";
test("simulation calibration, recording/export, test panel, replay, faults and responsive screen", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("request", (r) => {
    expect(new URL(r.url()).hostname).toBe("127.0.0.1");
  });
  await page.goto("/");
  await expect(page).toHaveTitle("Therabby Motion Logger v0.1");
  await page.getByRole("button", { name: "内容を確認して開始" }).click();
  await page.getByRole("button", { name: "SIMULATION", exact: true }).click();
  await expect(page.locator(".source")).toContainText("模擬データ");
  await page.getByRole("button", { name: "接続", exact: true }).click();
  await expect(page.locator(".connection")).toContainText("受信中");
  await page.getByLabel("模擬シナリオ").selectOption("still");
  await page.getByRole("button", { name: "◎ 校正", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "静止バイアス校正が完了しました",
    { timeout: 10000 },
  );
  await page.screenshot({
    path: "docs/screenshots/calibration-simulation.png",
  });
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "閉じる", exact: true })
    .click();
  await page.getByRole("button", { name: "● 記録開始" }).click();
  await expect(
    page.getByRole("button", { name: "Ⅱ 記録一時停止" }),
  ).toBeEnabled();
  await page.waitForTimeout(180);
  await page.getByRole("button", { name: "Ⅱ 記録一時停止" }).click();
  await page.getByRole("button", { name: "▶ 記録再開" }).click();
  await page.getByRole("button", { name: "■ 終了" }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "↓ CSV出力" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  await expect(
    page.getByRole("link", { name: "メタデータJSON" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "ダッシュボード", exact: true })
    .click();
  await page.getByLabel("模擬シナリオ").selectOption("tilt");
  await page.waitForTimeout(600);
  await page.screenshot({ path: "docs/screenshots/dashboard-simulation.png" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(
    await page
      .locator("footer")
      .evaluate((el) => el.getBoundingClientRect().bottom),
  ).toBeLessThanOrEqual(720);
  await page.getByRole("button", { name: "Ⅱ グラフ停止" }).click();
  await expect(
    page.getByRole("button", { name: "▶ グラフ再開" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "▶ グラフ再開" }).click();
  await page.getByRole("button", { name: "動作テスト", exact: true }).click();
  await page.getByRole("button", { name: "テスト開始", exact: true }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: "docs/screenshots/tests-simulation.png" });
  await page.getByRole("button", { name: "テスト終了", exact: true }).click();
  await page.getByLabel("模擬シナリオ").selectOption("invalid");
  await page
    .getByRole("button", { name: "ダッシュボード", exact: true })
    .click();
  await expect(page.locator(".graph-invalid").last()).toContainText(
    "ジャイロ無効",
  );
  await page.getByLabel("模擬シナリオ").selectOption("disconnect");
  await expect(page.locator(".connection")).toContainText("未接続");
  await page.getByLabel("模擬シナリオ").selectOption("still");
  await expect(page.locator(".connection")).toContainText("受信中");
  await page.getByRole("button", { name: "記録・再生", exact: true }).click();
  await page.getByRole("button", { name: "REPLAYに切替" }).click();
  await page.getByRole("button", { name: "模擬サンプル", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "▶ 再生", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "▶ 再生", exact: true }).click();
  await page.getByLabel("再生速度").selectOption("2");
  await page.getByLabel("再生位置").fill("8000");
  await expect(page.locator(".source")).toContainText("元は模擬データ");
  await page.screenshot({ path: "docs/screenshots/replay-simulation.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("button", { name: "ダッシュボード", exact: true })
    .click();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "docs/screenshots/mobile-replay-simulation.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
});
