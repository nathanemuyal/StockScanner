import { expect, test, type Page } from "@playwright/test";
import {
  adminLogin, adminTab, countsByLoc, enterBarcode, getDocRest, listDocsRest, newUser, readyWorker, saveUnits, seedBase, seedCatalog,
  setDocRest, setLocation, type P,
} from "./helpers";

const MANY: P[] = Array.from({ length: 14 }, (_, i) => ({ sku: `S${i}`, barcode: `72900000100${10 + i}`, description: `מוצר ${i}` }));

/** n products already counted on a shelf by the worker (fast path) */
async function seedShelf(uid: string, userName: string, location: string, n: number, minutesAgo = 5) {
  for (let i = 0; i < n; i++) {
    const p = MANY[i], id = `${location}__${p.sku}__${p.barcode}`;
    await setDocRest(`counts/${id}`, { sku: p.sku, barcode: p.barcode, description: p.description, location, areaId: null, uid, userName,
      quantityType: "יחידות", packageContent: 0, packageCount: 0, looseUnits: 0, quantity: i + 1 });
    const at = { timestampValue: new Date(Date.now() - minutesAgo * 60_000).toISOString() };
    await fetch(`http://127.0.0.1:8080/v1/projects/demo-stockscanner/databases/(default)/documents/counts/${id}?updateMask.fieldPaths=createdAt&updateMask.fieldPaths=updatedAt`, {
      method: "PATCH", headers: { Authorization: "Bearer owner", "Content-Type": "application/json" }, body: JSON.stringify({ fields: { createdAt: at, updatedAt: at } }),
    });
  }
}
const uidOf = async (name: string) => (await listDocsRest("users")).find((u) => u.data.name === name)!.id;
const save = async (page: Page, i: number) => { await enterBarcode(page, MANY[i].barcode); await saveUnits(page, "3"); };
const pick = (page: Page, name: string) => page.getByRole("alertdialog").getByRole("button", { name, exact: true }).click();

test.beforeEach(async () => { await seedBase(); await seedCatalog(MANY); });

test("the 11th מקט alerts the admin once and the worker goes on; the admin closes it, or deletes the shelf's count", async ({ browser }) => {
  const admin = await newUser(browser), w = await newUser(browser);
  admin.page.on("dialog", (d) => d.accept());
  await adminLogin(admin.page);
  await readyWorker(w.page, "אבי", null);
  const uid = await uidOf("אבי");
  await setLocation(w.page, "A-1");
  await seedShelf(uid, "אבי", "A-1", 9);
  await expect(w.page.getByText("נספרו במיקום (9)")).toBeVisible();
  await save(w.page, 9);
  const popup = admin.page.getByRole("alertdialog");
  await expect(popup).toHaveCount(0);
  await save(w.page, 10);
  await expect(popup.getByText("ספר 11 מקטים במדף")).toBeVisible();
  await save(w.page, 11); await save(w.page, 12);
  await expect.poll(async () => (await countsByLoc()).length).toBe(13);
  expect(await listDocsRest("alerts")).toHaveLength(1);
  expect((await getDocRest(`users/${uid}`))!.hold).toBeUndefined();

  // the page behind the alert stays usable
  await adminTab(admin.page, "התקדמות");
  await expect(admin.page.getByPlaceholder(/^חיפוש: מקט/)).toBeVisible();
  await expect(popup).toBeVisible();
  // it does not cover the buttons of the camera screen (a phone: both are at the bottom)
  await admin.page.setViewportSize({ width: 375, height: 700 });
  await admin.page.getByRole("button", { name: "זיהוי מוצר" }).click();
  await admin.page.locator(".w-scanner").getByRole("button", { name: "סגור" }).click({ timeout: 5000 });
  await expect(admin.page.locator(".w-scanner")).toHaveCount(0);
  await admin.page.setViewportSize({ width: 1280, height: 720 });
  await pick(admin.page, "ראיתי, סגור התראה");
  await expect(popup).toHaveCount(0);

  await w.page.getByRole("button", { name: "סיים מיקום" }).click();
  await setLocation(w.page, "B-1");
  await seedShelf(uid, "אבי", "B-1", 10, 1);
  await expect(w.page.getByText("נספרו במיקום (10)")).toBeVisible();
  await w.ctx.setOffline(true); // no connection: goes on all the same, the alert follows
  await save(w.page, 10);
  await enterBarcode(w.page, MANY[11].barcode);
  await expect(w.page.getByLabel("כמות יחידות")).toBeVisible();
  await w.ctx.setOffline(false);
  await expect(popup).toBeVisible({ timeout: 40_000 });
  await popup.getByText("מה נספר במדף").click();
  await pick(admin.page, "מחק את הספירה של המדף");
  await expect(popup).toHaveCount(0);
  expect((await countsByLoc()).map((c) => c.location)).toEqual(Array(13).fill("A-1"));
  await adminTab(admin.page, "חריגים");
  await expect(admin.page.getByText("הספירות שנמחקו (11)")).toBeVisible();
  await Promise.all([admin.ctx.close(), w.ctx.close()]);
});

test("a worker stopped by the older version counts on, and closing the alert clears the stop", async ({ browser }) => {
  const admin = await newUser(browser), w = await newUser(browser);
  await readyWorker(w.page, "אבי", null);
  const uid = await uidOf("אבי");
  await setDocRest("alerts/old1", { type: "shelf", uid, userName: "אבי", location: "A-1", skus: 11, status: "open" });
  await setDocRest(`users/${uid}`, { hold: { alertId: "old1", location: "A-1" } }, true);
  await w.page.reload();
  await setLocation(w.page, "A-1");
  await save(w.page, 0);
  await expect.poll(async () => (await countsByLoc()).length).toBe(1);
  await adminLogin(admin.page);
  await pick(admin.page, "ראיתי, סגור התראה");
  await expect.poll(async () => (await getDocRest(`users/${uid}`))!.hold).toBeUndefined();
  await Promise.all([admin.ctx.close(), w.ctx.close()]);
});

test("the 4th loaded shelf in a row alerts the admin and the worker goes on", async ({ browser }) => {
  const admin = await newUser(browser), w = await newUser(browser);
  await adminLogin(admin.page);
  await readyWorker(w.page, "אבי", null);
  const uid = await uidOf("אבי");
  await seedShelf(uid, "אבי", "A-1", 8, 40); await seedShelf(uid, "אבי", "A-2", 8, 30); await seedShelf(uid, "אבי", "A-3", 9, 20);
  await setLocation(w.page, "A-4");
  await seedShelf(uid, "אבי", "A-4", 7, 1);
  await expect(w.page.getByText("נספרו במיקום (7)")).toBeVisible();
  await save(w.page, 7);
  const popup = admin.page.getByRole("alertdialog");
  await expect(popup.getByText("4 מדפים עמוסים ברצף")).toBeVisible();
  await save(w.page, 8);
  await pick(admin.page, "ראיתי, סגור התראה");
  await expect(popup).toHaveCount(0);
  expect((await listDocsRest("alerts")).map((a) => a.data.status)).toEqual(["done"]);
  await Promise.all([admin.ctx.close(), w.ctx.close()]);
});

test("a count reset clears the alerts", async ({ browser }) => {
  const admin = await newUser(browser), w = await newUser(browser);
  await readyWorker(w.page, "אבי", null);
  await setLocation(w.page, "A-1");
  await seedShelf(await uidOf("אבי"), "אבי", "A-1", 10);
  await expect(w.page.getByText("נספרו במיקום (10)")).toBeVisible();
  await save(w.page, 10);
  await adminLogin(admin.page);
  await pick(admin.page, "אחר כך");
  await adminTab(admin.page, "ייצוא");
  await admin.page.getByRole("button", { name: "אפס ספירה" }).click();
  await admin.page.getByLabel("הורד גיבוי לפני האיפוס").uncheck();
  await admin.page.getByLabel("סיסמת המנהל הראשי").fill("secret123");
  await admin.page.getByRole("button", { name: "אפס עכשיו" }).click();
  await expect(admin.page.getByText("הספירה אופסה")).toBeVisible();
  await expect(w.page.getByRole("button", { name: "סרוק מוצר" })).toBeVisible();
  expect(await listDocsRest("alerts")).toEqual([]);
  await save(w.page, 0);
  await expect.poll(async () => (await countsByLoc()).length).toBe(1);
  await Promise.all([admin.ctx.close(), w.ctx.close()]);
});
