// Online sync tests run against a local Postgres + PostgREST set up like a
// Supabase project (tests/cloud/roles.sql, then supabase/schema.sql). They are
// skipped unless CF_PGRST (PostgREST address) and CF_DB_URL (a superuser
// connection, used to start groups the way the owner would) are set.
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";

export const PGRST = process.env.CF_PGRST;
export const DB = process.env.CF_DB_URL;
export const CLOUD = "http://cf-cloud.test";
// An anon key like Supabase's: a JWT with role "anon", signed with the server's
// secret (CF_JWT_SECRET, which PostgREST is started with).
const b64 = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
const unsigned = b64({ alg: "HS256", typ: "JWT" }) + "." + b64({ role: "anon", iss: "cf-test" });
export const ANON = unsigned + "." +
  createHmac("sha256", process.env.CF_JWT_SECRET || "").update(unsigned).digest("base64url");

export const sql = (q) => execFileSync("psql", [DB, "-tAqc", q], { encoding: "utf8" }).trim();
export const newGroup = () => sql("select cf_new_group()");

export async function rpc(fn, args) {
  const r = await fetch(`${PGRST}/rpc/${fn}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}

/** A browser "device" whose copy of the site points at the local stand-in. */
export async function device(browser, opts = {}) {
  const ctx = await browser.newContext({ serviceWorkers: "block", ...opts });
  await ctx.route("**/cloud-config.js", (r) =>
    r.fulfill({
      contentType: "text/javascript",
      body: `window.CF_CLOUD = { url: "${CLOUD}", key: "${ANON}" };`,
    }),
  );
  await ctx.route(`${CLOUD}/**`, async (r) => {
    // Requests answered here bypass setOffline, so honour it by hand.
    if (ctx.cfOffline) return r.abort("internetdisconnected");
    const u = new URL(r.request().url());
    const res = await r.fetch({ url: PGRST + u.pathname.replace(/^\/rest\/v1/, "") + u.search });
    await r.fulfill({ response: res });
  });
  return ctx.newPage();
}

export async function offline(page, on) {
  const ctx = page.context();
  ((ctx.cfOffline = on), await ctx.setOffline(on));
}

/** Join a group from an invite link and pick (or add) a player name. */
export async function joinAs(page, code, name) {
  await page.goto(`./#/join/${code}`);
  await page.getByRole("button", { name: "Join group" }).click();
  await page.getByRole("heading", { name: "Who are you?" }).waitFor();
  const mine = page.locator(".cf-sync-people button", { hasText: name });
  await page.waitForTimeout(300);
  if (await mine.count()) await mine.click();
  else {
    await page.getByLabel("New player").fill(name);
    await page.getByRole("button", { name: "Add me" }).click();
  }
  await page.getByText("You're synced with your group as").waitFor();
}

export const heroesOnServer = (code) =>
  JSON.parse(sql(`select coalesce(json_agg(json_build_object('id', id, 'rev', rev, 'name', data->>'name', 'deleted', deleted)), '[]') from cf_heroes where group_id = encode(sha256(convert_to('${code}', 'UTF8')), 'hex')`));
