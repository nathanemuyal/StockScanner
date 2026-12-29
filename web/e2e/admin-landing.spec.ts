import { expect, test } from "@playwright/test";
import { adminLogin, getDocRest, listDocsRest, newUser, readyWorker, seedBase, setDocRest } from "./helpers";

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

test("a promoted worker lands in the panel, can go to count and come back; a plain worker stays", async ({ browser }) => {
  const owner = await seedBase();
  const { ctx, page } = await newUser(browser);
  await readyWorker(page, "דני", null);
  await page.goto("/");
  await expect(page.getByPlaceholder("או הקלד מיקום")).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page).toHaveURL(/:5173\/$/);
  await expect(page.getByText("חזרה לניהול")).toHaveCount(0);

  const uid = (await listDocsRest("users"))[0].id;
  await setDocRest("config/admins", { uids: [owner, uid], owner, members: { [uid]: { email: "x" } } });
  expect((await getDocRest("config/admins"))!.uids).toContain(uid);
  await page.goto("/");
  await expect(page.getByRole("tab", { name: "עובדים" })).toBeVisible();

  await page.getByRole("button", { name: "לעבודה" }).click();
  await expect(page.getByPlaceholder("או הקלד מיקום")).toBeVisible();
  await page.getByRole("link", { name: "חזרה לניהול" }).click();
  await expect(page.getByRole("tab", { name: "עובדים" })).toBeVisible();
  await ctx.close();
});
