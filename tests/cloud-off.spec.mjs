import { test, expect } from "@playwright/test";

test("without a Supabase project configured, nothing about sync shows", async ({ browser }) => {
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  await ctx.route("**/cloud-config.js", (r) =>
    r.fulfill({ contentType: "text/javascript", body: 'window.CF_CLOUD = { url: "", key: "" };' }),
  );
  const page = await ctx.newPage();
  await page.goto("./");
  await expect(page.locator(".cf-syncbar")).toHaveCount(0);
  await expect(page.locator(".cf-prof-btn")).toHaveCount(0);
  await page.getByRole("button", { name: /Settings/ }).click();
  await expect(page.getByRole("menuitem", { name: /Profiles/ })).toHaveCount(0);
});

test("with it configured, the home page offers profiles but contacts nothing until you pick one", async ({ page }) => {
  const calls = [];
  page.on("request", (r) => r.url().includes("supabase.co") && calls.push(r.url()));
  await page.goto("./");
  await expect(page.locator(".cf-syncbar")).toContainText("Keep your heroes online in a profile");
  // Profiles has its own header button, not an entry under Rules & Homebrew.
  await expect(page.getByRole("banner").getByRole("button", { name: /^Profiles: none in use/ })).toBeVisible();
  await page.getByRole("button", { name: /Settings/ }).click();
  await expect(page.getByRole("menuitem", { name: /Profiles/ })).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(calls).toEqual([]);
});
