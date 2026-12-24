import { expect, test, type Page } from "@playwright/test";
import {
  adminLogin, adminTab, countsByLoc, enterBarcode, getDocRest, listDocsRest, newUser, readyWorker, saveUnits, seedBase, seedCatalog,
  setDocRest, setLocation, type P,
} from "./helpers";

const MANY: P[] = Array.from({ length: 14 }, (_, i) => ({ sku: `S${i}`, barcode: `72900000100${10 + i}`, description: `מוצר ${i}` }));
const WAIT = "יש להמתין למנהל המערכת";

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
/** the 11th product: it is saved and the screen is taken over */
const saveLast = async (page: Page, i: number) => {
  await enterBarcode(page, MANY[i].barcode);
  await page.getByLabel("כמות יחידות").fill("3");
  await page.getByRole("button", { name: "שמור והמשך" }).click();
};
const pick = (page: Page, name: string) => page.getByRole("alertdialog").getByRole("button", { name, exact: true }).click();

test.beforeEach(async () => { await seedBase(); await seedCatalog(MANY); });

test("the 11th מקט stops the worker; the admin approves, and later deletes and blocks", async ({ browser }) => {
  const admin = await newUser(browser), w = await newUser(browser);
  admin.page.on("dialog", (d) => d.accept());
  await adminLogin(admin.page);
  await readyWorker(w.page, "אבי", null);
  await setLocation(w.page, "A-1");
  await seedShelf(await uidOf("אבי"), "אבי", "A-1", 9);
  await expect(w.page.getByText("נספרו במיקום (9)")).toBeVisible();
  await save(w.page, 9);
  await expect(admin.page.getByRole("alertdialog")).toHaveCount(0);

  await saveLast(w.page, 10);
  await expect(w.page.getByText(WAIT)).toBeVisible();
  await expect(w.page.getByText("ההתראה נשלחה למנהל")).toBeVisible();
  await expect(w.page.getByRole("button", { name: "סרוק מוצר" })).toHaveCount(0);
  await w.page.reload();
  await expect(w.page.getByText(WAIT)).toBeVisible();

  const popup = admin.page.getByRole("alertdialog");
  await expect(popup.getByText("ספר 11 מקטים במדף")).toBeVisible();
  await popup.getByText("מה נספר במדף (11)").click();
  await expect(popup.getByRole("button", { name: "בצע" })).toBeDisabled();
  await pick(admin.page, "השאר"); await pick(admin.page, "שחרר להמשך"); await pick(admin.page, "בצע");
  await expect(popup).toHaveCount(0);
  await expect(w.page.getByText("המנהל אישר את הספירה במדף")).toBeVisible();
  await save(w.page, 11); // approved: not stopped again here
  await expect(w.page.getByText(WAIT)).toHaveCount(0);
  await expect.poll(async () => (await countsByLoc()).length).toBe(12);

  // another shelf
  await w.page.getByRole("button", { name: "סיים מיקום" }).click();
  await setLocation(w.page, "B-1");
  await seedShelf(await uidOf("אבי"), "אבי", "B-1", 10, 1);
  await expect(w.page.getByText("נספרו במיקום (10)")).toBeVisible();
  await saveLast(w.page, 10);
  await expect(popup.getByText("מה נספר במדף (11)")).toBeVisible();
  await pick(admin.page, "אחר כך");
  await expect(popup).toHaveCount(0);
  await adminTab(admin.page, "חריגים");
  const card = admin.page.getByTestId("alert-shelf");
  await card.getByRole("button", { name: "מחק" }).click();
  await card.getByRole("button", { name: "חסום" }).click();
  await card.getByRole("button", { name: "בצע" }).click();
  await expect(w.page.getByText("הגישה שלך נחסמה")).toBeVisible();
  await expect(admin.page.getByText("הספירה נמחקה, העובד נחסם")).toBeVisible();
  await expect(admin.page.getByText("הספירות שנמחקו (11)")).toBeVisible();
  expect((await countsByLoc()).map((c) => c.location)).toEqual(Array(12).fill("A-1"));
  expect(await getDocRest("shelfLocks/B-1")).toBeNull();
  await Promise.all([admin.ctx.close(), w.ctx.close()]);
});

test("delete and release: the worker counts the shelf again from the start", async ({ browser }) => {
  const admin = await newUser(browser), w = await newUser(browser);
  admin.page.on("dialog", (d) => d.accept());
  await admin.page.setViewportSize({ width: 375, height: 700 });
  await admin.page.goto("/admin");
  await admin.page.getByLabel("אימייל").fill("admin@test.local");
  await admin.page.getByLabel("סיסמה").fill("secret123");
  await admin.page.getByRole("button", { name: "כניסה" }).click();
  await readyWorker(w.page, "אבי", null);
  await setLocation(w.page, "A-1");
  await seedShelf(await uidOf("אבי"), "אבי", "A-1", 10);
  await expect(w.page.getByText("נספרו במיקום (10)")).toBeVisible();

  // no connection: stopped all the same, and the admin hears about it when it is back
  await w.ctx.setOffline(true);
  await saveLast(w.page, 10);
  await expect(w.page.getByText("ההתראה תישלח למנהל ברגע שיהיה חיבור")).toBeVisible();
  await w.ctx.setOffline(false);
  await expect(admin.page.getByRole("alertdialog")).toBeVisible({ timeout: 40_000 });
  await pick(admin.page, "מחק"); await pick(admin.page, "שחרר להמשך"); await pick(admin.page, "בצע");
  await expect(w.page.getByText("המנהל מחק את הספירה שלך במדף")).toBeVisible();
  await expect(w.page.getByText("נספרו במיקום (0)")).toBeVisible();
  await save(w.page, 0);
  await expect.poll(async () => (await countsByLoc()).length).toBe(1);
  await admin.page.getByRole("button", { name: "חריגים" }).click();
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
  await expect(w.page.getByText(WAIT)).toHaveCount(0);
  await save(w.page, 8);
  await pick(admin.page, "ראיתי, סגור התראה");
  await expect(popup).toHaveCount(0);
  expect((await listDocsRest("alerts")).map((a) => a.data.status)).toEqual(["done"]);
  await Promise.all([admin.ctx.close(), w.ctx.close()]);
});

test("a count reset lets a stopped worker go and clears the alerts", async ({ browser }) => {
  const admin = await newUser(browser), w = await newUser(browser);
  await readyWorker(w.page, "אבי", null);
  await setLocation(w.page, "A-1");
  await seedShelf(await uidOf("אבי"), "אבי", "A-1", 10);
  await expect(w.page.getByText("נספרו במיקום (10)")).toBeVisible();
  await saveLast(w.page, 10);
  await expect(w.page.getByText(WAIT)).toBeVisible();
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
