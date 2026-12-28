import { test, expect } from "@playwright/test";
const url = process.env.UI_URL ?? "http://127.0.0.1:5173/";
test.use({ channel: process.env.CHROME_CHANNEL || "chrome" });
test.beforeEach(async ({ page }) => {
  if (process.env.ADMIN_TOKEN)
    await page.addInitScript(
      (token) => sessionStorage.setItem("token", token),
      process.env.ADMIN_TOKEN,
    );
});
test("anonymous dashboard header grants no admin access", async ({
  request,
}) => {
  const result = await request.get(
    new URL("/api/v1/admin/settings", url).href,
    { headers: { "X-Local-Dashboard": "1" } },
  );
  expect(result.status()).toBe(401);
});
test("responsive overview and execution history", async ({ page }) => {
  await page.goto(url);
  await expect(page.getByText("Recent executions")).toBeVisible();
  for (const width of [1440, 1024, 800, 390]) {
    await page.setViewportSize({ width, height: 920 });
    await expect(page.locator(".plot svg").first()).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBe(width);
    if (process.env.CAPTURES)
      await page.screenshot({ path: `../.local/overview-${width}.png` });
  }
});
test("build, connect, run and inspect", async ({ page }) => {
  await page.goto(url);
  await page.getByText("Create workflow").click();
  await page.getByLabel("Workflow name").fill("Event routing");
  await page.getByText("Add task").click();
  await expect(page.locator(".taskNode")).toHaveCount(2);
  const start = page.locator(".source").first(),
    end = page.locator(".target").last();
  await expect(page.locator(".canvas")).toHaveAttribute("aria-busy", "false");
  await expect(start).toBeVisible();
  await start.hover();
  await page.mouse.down();
  const target = await end.boundingBox();
  await page.mouse.move(target!.x + 5, target!.y + 5, { steps: 15 });
  await page.mouse.up();
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByText("Start execution").click();
  await expect(page.getByText("Execution graph")).toBeVisible();
  await expect(page.locator(".taskNode.SUCCEEDED")).toHaveCount(2, {
    timeout: 10000,
  });
  await page.locator(".taskNode").last().click();
  await expect(page.getByText("Attempt history")).toBeVisible();
  await expect(page.getByText("#1")).toBeVisible();
});
