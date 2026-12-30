import { expect, test } from "@playwright/test";
import { adminLogin, adminTab, countsByLoc, enterBarcode, getDocRest, listDocsRest, newUser, readyWorker, saveUnits, seedBase, setDocRest, setLocation } from "./helpers";

test("a signed-in admin who opens the app lands in the panel, also without a connection", async ({ browser }) => {
  await seedBase();
  const { ctx, page } = await newUser(browser);
  await adminLogin(page);
  await page.goto("/");
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("tab", { name: "עובדים" })).toBeVisible();

  await page.route(/:8080\//, (r) => r.abort());
  await page.goto("/");
  await expect(page.getByRole("tab", { name: "עובדים" })).toBeVisible({ timeout: 30_000 });
  await page.unroute(/:8080\//);
  await page.goto("/"); // still signed in
  await expect(page.getByRole("tab", { name: "עובדים" })).toBeVisible();
  await ctx.close();
});

test("a promoted worker lands in the panel, counts there under their own name; a plain worker stays", async ({ browser }) => {
  const owner = await seedBase();
  const { ctx, page } = await newUser(browser);
  await readyWorker(page, "דני", null);
  await page.goto("/");
  await expect(page.getByPlaceholder("או הקלד מיקום")).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page).toHaveURL(/:5173\/$/);

  const uid = (await listDocsRest("users"))[0].id;
  await setDocRest("config/admins", { uids: [owner, uid], owner, members: { [uid]: { email: "x" } } });
  expect((await getDocRest("config/admins"))!.uids).toContain(uid);
  await page.goto("/");
  await expect(page.getByRole("tab", { name: "עובדים" })).toBeVisible();

  // no way out of the panel: neither a worker screen nor a sign-out, which would drop the worker's identity
  await expect(page.locator(".screen-header button")).toHaveCount(0);
  await adminTab(page, "ספירה");
  await setLocation(page, "A-1");
  await enterBarcode(page, "7290000000011");
  await saveUnits(page, "3");
  await expect.poll(countsByLoc).toMatchObject([{ uid, userName: "דני", sku: "1001", quantity: 3 }]);
  await page.setViewportSize({ width: 375, height: 700 });

  // opened without a connection: still the panel (from what this phone last saw), not a login form
  await page.route(/:8080\//, (r) => r.abort());
  await page.goto("/");
  await expect(page.getByRole("button", { name: "עובדים" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel("סיסמה")).toHaveCount(0);
  await ctx.close();
});

test("the side menu closes after a tab is clicked and the mouse leaves; the keyboard still opens it", async ({ browser }) => {
  await seedBase();
  const { ctx, page } = await newUser(browser);
  await adminLogin(page);
  const rail = page.locator(".rail");
  const width = async () => (await rail.boundingBox())!.width;
  await rail.getByRole("tab", { name: "עובדים" }).click();
  await expect.poll(width).toBeGreaterThan(200);
  await page.mouse.move(200, 500);
  await expect.poll(width).toBeLessThan(80);
  await page.keyboard.press("Tab");
  await expect.poll(width).toBeGreaterThan(200);
  await ctx.close();
});
