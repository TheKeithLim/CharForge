import { test, expect } from "@playwright/test";

test("without a Supabase project configured, nothing about sync shows", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator(".cf-syncbar")).toHaveCount(0);
  await page.getByRole("button", { name: /Settings/ }).click();
  await expect(page.getByRole("menuitem", { name: /Online sync/ })).toHaveCount(0);
});
