import { expect, test } from "@playwright/test";

test("accepted shell exposes the original navigation and action hierarchy", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const rail = page.getByRole("navigation", { name: "全局导航" });
  await expect(rail).toBeVisible();
  await expect(rail.locator(".approved-rail-nav button")).toHaveText([
    /工作台/, /项目库/, /知识库/, /产品库/, /工具库/, /本地库/,
  ]);
  await expect(rail.locator(".approved-account-entry")).toContainText("账户");
  await expect(page.getByRole("banner")).toBeVisible();
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.locator('button[data-mode="ai"]')).toHaveText("AI智能模式");
  await expect(page.locator('button[data-mode="expert"]')).toHaveText("技术专家模式");
});

test("accepted shell keeps keyboard focus and responsive controls visible", async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 900 });
  await page.goto("/");
  const aiButton = page.locator('button[data-mode="ai"]');
  await expect(aiButton).toBeVisible();
  await expect(page.locator(".approved-mobile-projects")).toBeVisible();
  await aiButton.focus();
  const style = await aiButton.evaluate((element) => getComputedStyle(element));
  expect(style.outlineStyle).not.toBe("none");
  const box = await aiButton.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(48);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
});
