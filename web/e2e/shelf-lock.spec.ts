import { expect, test } from "@playwright/test";
import {
  adminLogin, adminTab, attachPhoto, countsByLoc, enterBarcode, getDocRest, listDocsRest, newUser, PRODUCTS, readyWorker, saveUnits, seedBase,
  setLocation,
} from "./helpers";

const typeLocation = async (page: import("@playwright/test").Page, loc: string) => {
  await page.getByPlaceholder("או הקלד מיקום").fill(loc);
  await page.getByRole("button", { name: "אישור" }).click();
};

test("a shelf is locked while someone counts on it, opens when they leave, and the last count wins", async ({ browser }) => {
  await seedBase();
  const a = await newUser(browser), b = await newUser(browser);
  await readyWorker(a.page, "אבי", null); await readyWorker(b.page, "בני", null);
  await setLocation(a.page, "A-1");
  await enterBarcode(a.page, PRODUCTS[0].barcode);
  await saveUnits(a.page, "4");

  await typeLocation(b.page, "a-1"); // the same shelf in small letters
  await expect(b.page.getByText("אבי סופר בו עכשיו")).toBeVisible();
  await expect(b.page.getByRole("button", { name: "סרוק מוצר" })).toHaveCount(0);

  // A keeps the shelf after a reload
  await a.page.reload();
  await expect(a.page.getByRole("button", { name: "סרוק מוצר" })).toBeVisible();
  await expect(b.page.getByText("אבי סופר בו עכשיו")).toBeVisible();

  // A finishes: B gets in without doing anything, and B's count replaces A's
  await a.page.getByRole("button", { name: "סיים מיקום" }).click();
  await expect(b.page.getByRole("button", { name: "סרוק מוצר" })).toBeVisible();
  await enterBarcode(b.page, PRODUCTS[0].barcode);
  await expect(b.page.getByText("השמירה תחליף את הכמות")).toBeVisible();
  await saveUnits(b.page, "9");
  await expect.poll(async () => (await countsByLoc()).map((c) => [c.quantity, c.userName])).toEqual([[9, "בני"]]);
  await b.page.getByRole("button", { name: "סיים מיקום" }).click();
  await expect.poll(async () => (await listDocsRest("shelfLocks")).length).toBe(0);
  await Promise.all([a.ctx.close(), b.ctx.close()]);
});

test("a worker back on a finished shelf (its QR) replaces the count instead of adding to it", async ({ browser }) => {
  await seedBase();
  const { ctx, page } = await newUser(browser);
  await readyWorker(page, "אבי", null);
  await setLocation(page, "A-1");
  await enterBarcode(page, PRODUCTS[0].barcode);
  await page.getByRole("button", { name: "המלץ על שם אחר" }).click();
  await page.getByLabel("המלצה לשם אחר למוצר").fill("שם טוב יותר");
  await saveUnits(page, "4");
  // the state a QR scan of the finished shelf leaves (a test browser has no real camera)
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("activeLocation:"))!;
    localStorage.setItem(key.replace("activeLocation", "revisitLocation"), JSON.stringify({ location: "A-1", added: [] }));
  });
  await page.reload();
  await expect(page.getByText("ספירה חדשה של מוצר תחליף את הקודמת")).toBeVisible();
  for (const n of ["50", "5"]) { // a typo, then the right figure
    await enterBarcode(page, PRODUCTS[0].barcode);
    await saveUnits(page, n);
  }
  await expect(page.getByText("נספרו בביקור הזה (1)")).toBeVisible();
  await expect.poll(async () => (await countsByLoc()).map((c) => c.quantity)).toEqual([5]);
  expect((await countsByLoc())[0].nameNote).toBe("שם טוב יותר"); // hidden on the way back, but not lost
  await ctx.close();
});

test("an admin sees the shelves in use and frees one; a lock left behind expires", async ({ browser }) => {
  await seedBase();
  const admin = await newUser(browser), a = await newUser(browser);
  await readyWorker(a.page, "אבי", null);
  await setLocation(a.page, "A-1");
  await adminLogin(admin.page);
  await adminTab(admin.page, "התקדמות");
  await expect(admin.page.getByText("מדפים בספירה עכשיו (1)")).toBeVisible();
  admin.page.on("dialog", (d) => d.accept());
  await admin.page.getByRole("button", { name: "שחרר נעילה" }).click();
  await expect(a.page.getByText("המנהל שחרר את המדף")).toBeVisible();
  await a.page.getByRole("button", { name: "המשך לספור כאן" }).click();
  await expect(a.page.getByRole("button", { name: "סרוק מוצר" })).toBeVisible();
  await a.page.getByRole("button", { name: "סיים מיקום" }).click();

  // left 31 minutes ago by someone who closed the phone
  const at = new Date(Date.now() - 31 * 60_000).toISOString();
  await fetch("http://127.0.0.1:8080/v1/projects/demo-stockscanner/databases/(default)/documents/shelfLocks/A-2", {
    method: "PATCH", headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
    body: JSON.stringify({ fields: { location: { stringValue: "A-2" }, uid: { stringValue: "gone" }, userName: { stringValue: "גדי" }, at: { timestampValue: at } } }),
  });
  await setLocation(a.page, "A-2");
  await expect(a.page.getByRole("button", { name: "סרוק מוצר" })).toBeVisible();
  await expect.poll(async () => (await getDocRest("shelfLocks/A-2"))!.userName).toBe("אבי");
  await Promise.all([admin.ctx.close(), a.ctx.close()]);
});

test("the same unknown barcode sent twice from one shelf counts once, by the last one", async ({ browser }) => {
  await seedBase();
  const a = await newUser(browser), w = await newUser(browser);
  await readyWorker(w.page, "אבי", null);
  await setLocation(w.page, "A-1");
  for (const n of ["7", "8"]) {
    await enterBarcode(w.page, "999888777666");
    await w.page.getByLabel("כמות יחידות").fill(n);
    await attachPhoto(w.page);
    await w.page.getByRole("button", { name: "שלח למנהל" }).click();
  }
  await adminLogin(a.page);
  await adminTab(a.page, "לא מוכרים");
  for (const left of [1, 0]) { // newest first: the older one is linked last and must not win
    await a.page.getByRole("button", { name: "שייך למוצר קיים" }).first().click();
    await a.page.getByPlaceholder("חיפוש לפי מקט / תיאור").fill("שוקולד");
    await a.page.getByRole("button", { name: /שוקולד מריר/ }).click();
    await expect(a.page.getByText("999888777666")).toHaveCount(left);
  }
  expect((await countsByLoc()).map((c) => c.quantity)).toEqual([8]);
  await Promise.all([a.ctx.close(), w.ctx.close()]);
});
