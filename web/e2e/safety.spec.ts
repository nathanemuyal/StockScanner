import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { adminLogin, adminTab, countsByLoc, enterBarcode, listDocsRest, newUser, readyWorker, saveUnits, seedBase, setDocRest, setLocation } from "./helpers";

const uidOf = async () => (await listDocsRest("users"))[0].id;
/** The copies are written to disk, and the app is closed. */
const close = async (page: Page) => { await page.waitForTimeout(500); await page.goto("about:blank"); };

test.beforeEach(() => seedBase());

test("counted without a connection and the app closed: it arrives when the app is opened, with no notice", async ({ browser }) => {
  const { ctx, page } = await newUser(browser);
  await readyWorker(page, "דנה", null);
  await setLocation(page, "A-1");
  await ctx.setOffline(true);
  await enterBarcode(page, "7290000000011"); await saveUnits(page, "7");
  await expect(page.getByText("1 ספירות ממתינות לשליחה")).toBeVisible();
  await close(page);
  await ctx.setOffline(false);
  expect(await countsByLoc()).toEqual([]);
  await page.goto("/");
  await expect.poll(countsByLoc, { timeout: 30_000 }).toMatchObject([{ sku: "1001", quantity: 7 }]);
  await page.waitForTimeout(2000);
  await expect(page.getByText(/לא נקלטו בשרת/)).toHaveCount(0);
  await ctx.close();
});

test("a count the server refused after a restart is kept: the worker is told, saves it to a file and sends it again", async ({ browser }) => {
  const { ctx, page } = await newUser(browser);
  await readyWorker(page, "דנה", null);
  await setLocation(page, "A-1");
  await ctx.setOffline(true);
  await enterBarcode(page, "7290000000011"); await saveUnits(page, "7");
  await close(page);
  await setDocRest(`users/${await uidOf()}`, { areaId: "area9" }, true); // moved to another area meanwhile: the rules refuse the count
  await ctx.setOffline(false);
  await page.goto("/");
  await expect(page.getByText("1 ספירות לא נקלטו בשרת")).toBeVisible({ timeout: 30_000 });
  expect(await countsByLoc()).toEqual([]);
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "שמור לקובץ" }).click()]);
  expect(readFileSync((await file.path())!, "utf8")).toContain("7290000000011");
  await page.reload();
  await expect(page.getByText("1 ספירות לא נקלטו בשרת")).toBeVisible();
  await page.getByRole("button", { name: "שלח שוב" }).click();
  await expect(page.getByText(/לא נקלטו בשרת/)).toHaveCount(0);
  await expect.poll(countsByLoc).toMatchObject([{ sku: "1001", quantity: 7, areaId: "area9" }]);
  await ctx.close();
});

test("a refused count does not replace one made later by someone else", async ({ browser }) => {
  const { ctx, page } = await newUser(browser), b = await newUser(browser);
  await readyWorker(page, "דנה", null);
  const uid = await uidOf();
  await setLocation(page, "A-1");
  await ctx.setOffline(true);
  await enterBarcode(page, "7290000000011"); await saveUnits(page, "7");
  await close(page);
  await setDocRest(`users/${uid}`, { areaId: "area9" }, true);
  await fetch("http://127.0.0.1:8080/v1/projects/demo-stockscanner/databases/(default)/documents/shelfLocks/A-1", { method: "DELETE", headers: { Authorization: "Bearer owner" } });
  await adminLogin(b.page);
  b.page.on("dialog", (d) => d.accept());
  await adminTab(b.page, "ספירה");
  await b.page.getByPlaceholder("או הקלד מיקום").fill("A-1"); await b.page.getByPlaceholder("או הקלד מיקום").press("Enter");
  await enterBarcode(b.page, "7290000000011"); await saveUnits(b.page, "9");
  await expect.poll(countsByLoc).toMatchObject([{ quantity: 9 }]);
  await ctx.setOffline(false);
  await page.goto("/");
  await page.waitForTimeout(6000);
  await expect(page.getByText(/לא נקלטו בשרת/)).toHaveCount(0);
  expect(await countsByLoc()).toMatchObject([{ quantity: 9 }]);
  await Promise.all([ctx.close(), b.ctx.close()]);
});
