import { expect, test } from "@playwright/test";
import {
  adminLogin, adminTab, attachPhoto, catalogXlsx, countsByLoc, enterBarcode, getDocRest, listDocsRest, newUser, PRODUCTS, readyWorker,
  saveUnits, seedBase, setDocRest, setLocation,
} from "./helpers";

const item = (barcode: string) => ({
  barcode, description: "", quantity: 7, location: "A-3", areaId: null, uid: "u1", userName: "יעל", status: "open",
});

test("blocking or deleting a promoted worker also takes away the admin access", async ({ browser }) => {
  const owner = await seedBase();
  const a = await newUser(browser), w = await newUser(browser);
  await readyWorker(w.page, "דני", null);
  const uid = (await listDocsRest("users"))[0].id;
  const promote = () => setDocRest("config/admins", { uids: [owner, uid], owner, members: { [uid]: { email: "x" } } });
  await promote();
  await w.page.goto("/admin");
  await expect(w.page.getByRole("tab", { name: "עובדים" })).toBeVisible();
  await adminLogin(a.page);
  a.page.on("dialog", (d) => d.accept());
  await a.page.getByRole("button", { name: "חסום" }).click();
  await expect.poll(async () => (await getDocRest("config/admins"))!.uids).toEqual([owner]);
  expect((await getDocRest(`users/${uid}`))!.status).toBe("blocked");
  await expect(w.page.getByText("הגישה שלך נחסמה")).toBeVisible(); // the open panel closes by itself
  await promote();
  await expect(a.page.getByRole("button", { name: "הסר ממנהלים" })).toBeVisible();
  await a.page.getByRole("button", { name: "מחק", exact: true }).click();
  await expect.poll(async () => (await getDocRest("config/admins"))!.uids).toEqual([owner]);
  expect(await getDocRest(`users/${uid}`)).toBeNull();
  await Promise.all([a.ctx.close(), w.ctx.close()]);
});

test("a cut catalog upload leaves the current catalog whole; the next upload cleans up after it", async ({ browser }) => {
  await seedBase();
  // what a cut upload leaves behind: chunks of the next version, settings still on version 1
  for (const i of [0, 1, 2]) await setDocRest(`catalog/v2_${i}`, { idx: i, version: 2, products: [] });
  const w = await newUser(browser), a = await newUser(browser);
  await readyWorker(w.page, "דני", null);
  await setLocation(w.page, "A-1");
  await enterBarcode(w.page, PRODUCTS[0].barcode);
  await expect(w.page.getByLabel("כמות יחידות")).toBeVisible();

  await adminLogin(a.page);
  await adminTab(a.page, "קטלוג");
  await a.page.getByLabel("העלאת אקסל מקורי").setInputFiles({ name: "new.xlsx", mimeType: "application/octet-stream", buffer: catalogXlsx() });
  await a.page.getByRole("button", { name: "אשר והעלה" }).click();
  await expect(a.page.getByText("הקטלוג הועלה (גרסה 2")).toBeVisible();
  expect((await listDocsRest("catalog")).map((d) => d.id)).toEqual(["v2_0"]);
  await w.page.reload();
  await enterBarcode(w.page, PRODUCTS[1].barcode);
  await expect(w.page.getByLabel("כמות יחידות")).toBeVisible();
  await Promise.all([a.ctx.close(), w.ctx.close()]);
});

test("two admins linking the same item count it once", async ({ browser }) => {
  await seedBase();
  await setDocRest("unknownItems/x1", item("999888777666"));
  const admins = [await newUser(browser), await newUser(browser)];
  for (const { page } of admins) {
    await adminLogin(page); await adminTab(page, "לא מוכרים");
    await page.getByRole("button", { name: "שייך למוצר קיים" }).click();
    await page.getByPlaceholder("חיפוש לפי מקט / תיאור").fill("שוקולד");
    await expect(page.getByRole("button", { name: /שוקולד מריר/ })).toBeVisible();
  }
  await Promise.all(admins.map(({ page }) => page.getByRole("button", { name: /שוקולד מריר/ }).click()));
  await expect.poll(async () => (await getDocRest("unknownItems/x1"))!.status).toBe("linked");
  await admins[0].page.waitForTimeout(1500);
  expect((await countsByLoc()).map((c) => c.quantity)).toEqual([7]);
  await Promise.all(admins.map((x) => x.ctx.close()));
});

test("clearing the quantity in the admin edit does not store 0", async ({ browser }) => {
  await seedBase();
  await setDocRest("counts/c1", { sku: "1001", barcode: "1", description: "חלב", location: "A-1", areaId: null, uid: "u", userName: "דני",
    quantityType: "אריזות", packageContent: 12, packageCount: 5, looseUnits: 0, quantity: 60 });
  const { ctx, page } = await newUser(browser);
  await adminLogin(page); await adminTab(page, "התקדמות");
  page.once("dialog", (d) => d.accept(""));
  await page.getByRole("button", { name: "ערוך" }).click();
  await expect(page.getByText("הכמות לא שונתה")).toBeVisible();
  expect((await countsByLoc())[0]).toMatchObject({ quantity: 60, quantityType: "אריזות" });
  await ctx.close();
});

test("a code with a slash (QR link) can be linked, and is known afterwards", async ({ browser }) => {
  await seedBase();
  const code = "https://example.com/p/AB/12?" + "x".repeat(60);
  const a = await newUser(browser), w = await newUser(browser);
  await readyWorker(w.page, "דני", null);
  await setLocation(w.page, "A-1");
  await enterBarcode(w.page, code);
  await attachPhoto(w.page);
  await w.page.getByRole("button", { name: "שלח למנהל" }).click();
  await adminLogin(a.page); await adminTab(a.page, "לא מוכרים");
  await a.page.getByRole("button", { name: "שייך למוצר קיים" }).click();
  await a.page.getByPlaceholder("חיפוש לפי מקט / תיאור").fill("שוקולד");
  await a.page.getByRole("button", { name: /שוקולד מריר/ }).click();
  await expect(a.page.getByText("אין פריטים לא מוכרים.")).toBeVisible();
  expect((await countsByLoc())[0]).toMatchObject({ sku: "0003", quantity: 1, barcode: code });
  await w.page.reload();
  await enterBarcode(w.page, code);
  await expect(w.page.getByText("שוקולד מריר").first()).toBeVisible();
  await expect(w.page.getByLabel("כמות יחידות")).toBeVisible();
  await Promise.all([a.ctx.close(), w.ctx.close()]);
});

test("a shelf typed in small letters is the same shelf", async ({ browser }) => {
  await seedBase();
  const { ctx, page } = await newUser(browser);
  await readyWorker(page, "דני", null);
  await setLocation(page, "a-1");
  await enterBarcode(page, PRODUCTS[0].barcode);
  await saveUnits(page, "4");
  await expect.poll(async () => (await countsByLoc()).map((c) => c.location)).toEqual(["A-1"]);
  await ctx.close();
});

test("a failed rejection says so on the item itself; a rejected item leaves the list at once", async ({ browser }) => {
  await seedBase();
  for (const [id, quantity] of [["u1", 14], ["u2", 141]] as const) {
    await setDocRest(`unknownItems/${id}`, { barcode: "7290101790488", description: "", quantity, location: "A-1", areaId: null, uid: "w", userName: "w", status: "open" });
  }
  const { ctx, page } = await newUser(browser);
  await adminLogin(page); await adminTab(page, "לא מוכרים");
  const card = page.locator(".card", { hasText: "כמות: 141" });
  await page.route(/:commit/, (r) => r.fulfill({ status: 403, json: { error: { code: 403, status: "PERMISSION_DENIED", message: "no" } } }));
  await card.getByRole("button", { name: "דחה" }).click();
  await expect(card.getByText(/הפעולה נכשלה/)).toBeVisible();
  await page.unroute(/:commit/);
  await card.getByRole("button", { name: "דחה" }).click();
  await expect(card).toHaveCount(0);
  await expect(page.locator(".card", { hasText: "כמות: 14 " })).toBeVisible();
  expect((await getDocRest("unknownItems/u2"))!.status).toBe("rejected");
  expect((await getDocRest("unknownItems/u1"))!.status).toBe("open");
  await ctx.close();
});
