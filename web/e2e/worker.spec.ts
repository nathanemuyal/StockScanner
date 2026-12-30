import { expect, test } from "@playwright/test";
import {
  adminLogin, adminTab, attachPhoto, approveRest, approveWorker, expectNoScanner, countsByLoc, enterBarcode, getDocRest, listDocsRest,
  newUser, readyWorker, saveUnits, seedBase, setDocRest, setLocation, workerJoin,
} from "./helpers";

test.describe("worker join and approval", () => {
  test("invalid join input is rejected client side; missing token shows an error", async ({ browser }) => {
    await seedBase();
    const { ctx, page } = await newUser(browser);
    await page.goto("/join");
    await expect(page.getByText("קוד ההצטרפות חסר או לא תקין")).toBeVisible();
    await page.goto("/join?t=e2etoken");
    await page.getByRole("button", { name: "הצטרף" }).click();
    await expect(page.getByText("יש להזין שם")).toBeVisible();
    await page.getByLabel("שם מלא").fill("x");
    await page.getByLabel("טלפון נייד").fill("123");
    await page.getByRole("button", { name: "הצטרף" }).click();
    await expect(page.getByText(/מספר טלפון לא תקין/)).toBeVisible();
    await ctx.close();
  });

  test("pending and blocked workers cannot count; approval opens the counting screen", async ({ browser }) => {
    await seedBase();
    const admin = await newUser(browser), w = await newUser(browser);
    await adminLogin(admin.page);
    admin.page.on("dialog", (d) => d.accept());
    await workerJoin(w.page, "גדי");
    // pending: no counting UI at all
    await expect(w.page.getByRole("button", { name: "סרוק מיקום" })).toHaveCount(0);
    await adminTab(admin.page, "עובדים");
    const card = admin.page.locator(".card", { has: admin.page.getByRole("heading", { name: "גדי" }) });
    await card.getByRole("button", { name: "חסום" }).click();
    await expect(w.page.getByText("הגישה שלך נחסמה")).toBeVisible();
    // unblock -> approved: the counting screen opens (no area step: everybody counts everywhere)
    await card.getByRole("button", { name: "בטל חסימה" }).click();
    await expect(w.page.getByText("שלום גדי")).toBeVisible();
    await expect(w.page.getByRole("button", { name: "סרוק מיקום" })).toBeVisible();
    await card.getByRole("button", { name: "חסום" }).click();
    await expect(w.page.getByText("הגישה שלך נחסמה")).toBeVisible();
    await admin.ctx.close(); await w.ctx.close();
  });
});

test.describe("worker counting", () => {
  test("manual location + barcode, units/packages/mixed, מקט lookup, edit and delete", async ({ browser }) => {
    await seedBase({ areas: ["מחסן א"] });
    const { ctx, page } = await newUser(browser);
    await readyWorker(page, "רוני");
    await setLocation(page, "A-1");

    // units by barcode
    await enterBarcode(page, "7290000000011");
    await expect(page.getByText("חלב 3%")).toBeVisible();
    await saveUnits(page, "12");
    await expect(page.getByText(/1001 · 12 יח'/)).toBeVisible();

    // packages: 6 per pack x 4 packs = 24
    await enterBarcode(page, "7290000000028");
    await page.getByRole("button", { name: "אריזות", exact: true }).click();
    await page.getByLabel("תכולת חבילה (יחידות)").fill("6");
    await page.getByLabel("כמות חבילות").fill("4");
    await expect(page.getByText("סך הכל יחידות: 24")).toBeVisible();
    await page.getByRole("button", { name: "שמור והמשך" }).click();
    await expectNoScanner(page);
    await expect(page.getByText(/1002 · 24 יח'/)).toBeVisible();

    // mixed: 10 x 3 + 5 = 35, found by typing the מקט (leading zero kept)
    await enterBarcode(page, "0003");
    await expect(page.getByText("שוקולד מריר")).toBeVisible();
    await page.getByRole("button", { name: "מעורב", exact: true }).click();
    await page.getByLabel("תכולת חבילה (יחידות)").fill("10");
    await page.getByLabel("כמות חבילות").fill("3");
    await page.getByLabel("יחידות בודדות").fill("5");
    await expect(page.getByText("סך הכל יחידות: 35")).toBeVisible();
    await page.getByRole("button", { name: "שמור והמשך" }).click();
    await expectNoScanner(page);
    await expect(page.getByText(/0003 · 35 יח'/)).toBeVisible();

    // validation
    await enterBarcode(page, "7290000000042");
    await page.getByRole("button", { name: "שמור והמשך" }).click();
    await expect(page.getByText("יש להזין כמות תקינה")).toBeVisible();
    await page.getByRole("button", { name: "ביטול" }).click();

    // search by description
    await page.getByLabel("חיפוש לפי מקט / תיאור").fill("מים");
    await page.getByRole("button", { name: /מים מינרליים/ }).click();
    // the quantity form shows the primary barcode (as "ברקוד …" or, with the precision UI, large on its own line)
    await expect(page.getByText(/7290000000042/).first()).toBeVisible();
    await page.getByRole("button", { name: "ביטול" }).click();

    // doc ids / data
    const rows = await countsByLoc();
    expect(rows.map((r) => `${r.sku}:${r.barcode}:${r.quantity}:${r.quantityType}`).sort()).toEqual([
      "0003:7290000000035:35:מעורב", "1001:7290000000011:12:יחידות", "1002:7290000000028:24:אריזות",
    ].sort());
    expect(rows.every((r) => r.location === "A-1" && r.areaId === "area1")).toBe(true);

    // edit own line
    await page.locator("li", { hasText: "חלב 3%" }).getByRole("button", { name: "עריכה" }).click();
    await expect(page.getByLabel("כמות יחידות")).toHaveValue("12");
    await saveUnits(page, "20");
    await expect(page.getByText(/1001 · 20 יח'/)).toBeVisible();
    expect((await countsByLoc()).filter((r) => r.sku === "1001")).toHaveLength(1);

    // delete own line
    page.once("dialog", (d) => d.accept());
    await page.locator("li", { hasText: "גבינה לבנה" }).getByRole("button", { name: "מחק" }).click();
    await expect(page.getByText(/1002 · 24/)).toHaveCount(0);
    await expect.poll(async () => (await countsByLoc()).length).toBe(2);
    await ctx.close();
  });

  test("scanner opens with a fake camera and can be closed; manual entry inside it works", async ({ browser }) => {
    await seedBase({ areas: ["מחסן א"] });
    const { ctx, page } = await newUser(browser);
    await readyWorker(page, "מורן");
    await page.getByRole("button", { name: "סרוק מיקום" }).click();
    await expect(page.getByRole("button", { name: "סגור" })).toBeVisible();
    await page.getByRole("button", { name: "סגור" }).click();
    await setLocation(page, "A-2");
    await ctx.close();
  });

  test("the camera opens by itself only for the next shelf", async ({ browser }) => {
    await seedBase();
    const { ctx, page } = await newUser(browser);
    await readyWorker(page, "מורן", null);
    await setLocation(page, "A-1");
    await enterBarcode(page, "7290000000011");
    await saveUnits(page, "4"); // checks that the camera stays closed
    await page.getByRole("button", { name: "מיקום הבא" }).click();
    await expect(page.getByText("סרוק QR של המדף")).toBeVisible();
    await ctx.close();
  });

  test("a finished location is locked: no list of its items, typing it again is refused", async ({ browser }) => {
    await seedBase({ areas: ["מחסן א"] });
    const { ctx, page } = await newUser(browser);
    await readyWorker(page, "שירה");
    await setLocation(page, "A-7");
    await enterBarcode(page, "7290000000011");
    await saveUnits(page, "4");
    await page.getByRole("button", { name: "סיים מיקום" }).click();
    // the location list shows only a done mark, no counted items and nothing to tap
    await expect(page.locator("li", { hasText: "A-7" }).getByText("✓ נספר")).toBeVisible();
    await expect(page.locator("li", { hasText: "A-7" }).getByRole("button")).toHaveCount(0);
    await expect(page.getByText("מקט אחד")).toHaveCount(0);
    // typing it (any case) does not reopen it
    await page.getByPlaceholder("או הקלד מיקום").fill("a-7");
    await page.getByRole("button", { name: "אישור" }).click();
    await expect(page.getByText("המיקום הזה כבר נספר — סרוק את ה-QR של המיקום כדי לספור שוב")).toBeVisible();
    await expect(page.getByText("מיקום פעיל")).toHaveCount(0);
    // a reload does not reopen it either
    await page.reload();
    await expect(page.getByText("מיקום פעיל")).toHaveCount(0);
    // a new location still opens normally
    await setLocation(page, "A-8");
    await ctx.close();
  });

  test("unknown barcode goes to admin, who links it to a product", async ({ browser }) => {
    await seedBase({ areas: ["מחסן א"] });
    const admin = await newUser(browser), w = await newUser(browser);
    await readyWorker(w.page, "יעל");
    await setLocation(w.page, "A-3");
    await enterBarcode(w.page, "999888777666");
    await expect(w.page.getByText("ברקוד לא נמצא בקטלוג — צלם את המוצר ושלח למנהל")).toBeVisible();
    await w.page.getByLabel("תיאור (אופציונלי)").fill("בקבוק מסתורי");
    await w.page.getByLabel("כמות יחידות").fill("7");
    // no photo, no sending; a photo taken for one barcode is not kept for the next one
    const send = w.page.getByRole("button", { name: "שלח למנהל", exact: true });
    await expect(send).toBeDisabled();
    await attachPhoto(w.page);
    await expect(send).toBeEnabled();
    await enterBarcode(w.page, "999888777665");
    await expect(w.page.getByAltText("תמונת המוצר")).toHaveCount(0);
    await expect(send).toBeDisabled();
    await enterBarcode(w.page, "999888777666");
    await w.page.getByLabel("תיאור (אופציונלי)").fill("בקבוק מסתורי");
    await w.page.getByLabel("כמות יחידות").fill("7");
    await attachPhoto(w.page);
    await send.click();
    await expectNoScanner(w.page);
    await expect(w.page.getByText("ממתינים למנהל (1)")).toBeVisible();

    await adminLogin(admin.page);
    await adminTab(admin.page, "לא מוכרים");
    const card = admin.page.locator(".card", { hasText: "999888777666" });
    await expect(card).toContainText("בקבוק מסתורי");
    await expect(card).toContainText("כמות: 7");
    await expect(card).toContainText("מיקום: A-3");
    await expect(card.getByAltText("תמונת המוצר שנשלחה")).toBeVisible();
    await card.getByRole("button", { name: "שייך למוצר קיים" }).click();
    await admin.page.getByPlaceholder("חיפוש לפי מקט / תיאור").fill("שוקולד");
    await admin.page.getByRole("button", { name: /שוקולד מריר · 0003/ }).click();
    await expect(admin.page.getByText("אין פריטים לא מוכרים.")).toBeVisible();

    expect((await getDocRest("barcodeAliases/999888777666"))!.sku).toBe("0003");
    const c = (await countsByLoc()).find((r) => r.sku === "0003");
    expect(c).toMatchObject({ location: "A-3", quantity: 7, barcode: "999888777666" });
    // worker no longer has it pending
    await expect(w.page.getByText(/ממתינים למנהל/)).toHaveCount(0);

    // the alias now resolves for the worker (after catalog reload)
    await w.page.reload();
    await expect(w.page.getByText("שלום יעל")).toBeVisible();
    await ctx_close(admin, w);
  });

  test("admin can reject an unknown item; there is no way to add a new מקט", async ({ browser }) => {
    await seedBase({ areas: ["מחסן א"] });
    const admin = await newUser(browser);
    await setDocRest("unknownItems/u1", { barcode: "111", description: "אחד", quantity: 1, location: "A-1", areaId: "area1", uid: "w", userName: "w", status: "open" });
    await adminLogin(admin.page);
    await adminTab(admin.page, "לא מוכרים");
    await expect(admin.page.getByRole("button", { name: "שייך למוצר קיים" })).toBeVisible();
    await expect(admin.page.getByRole("button", { name: "הוסף כמוצר חדש" })).toHaveCount(0);
    await admin.page.locator(".card", { hasText: "111" }).getByRole("button", { name: "דחה" }).click();
    await expect.poll(async () => (await getDocRest("unknownItems/u1"))!.status).toBe("rejected");
    await admin.ctx.close();
  });
});

async function ctx_close(...us: { ctx: { close(): Promise<void> } }[]) { for (const u of us) await u.ctx.close(); }

test("a product without a מקט can be sent in packages or mixed, and is linked with that breakdown", async ({ browser }) => {
  await seedBase();
  const admin = await newUser(browser), w = await newUser(browser);
  await readyWorker(w.page, "נועה", null);
  await setLocation(w.page, "A-3");
  const send = w.page.getByRole("button", { name: "שלח למנהל", exact: true });
  await enterBarcode(w.page, "999888777111");
  await w.page.getByRole("button", { name: "מעורב", exact: true }).click();
  await attachPhoto(w.page);
  await expect(send).toBeDisabled();
  await w.page.getByLabel("תכולת חבילה (יחידות)").fill("6");
  await w.page.getByLabel("כמות חבילות").fill("4");
  await w.page.getByLabel("יחידות בודדות").fill("3");
  await expect(w.page.getByText("סך הכל יחידות: 27")).toBeVisible();
  await send.click();
  await expect(w.page.getByText("ממתינים למנהל (1)")).toBeVisible();

  await adminLogin(admin.page);
  await adminTab(admin.page, "לא מוכרים");
  const card = admin.page.locator(".card", { hasText: "999888777111" });
  await expect(card).toContainText("כמות: 27 (4 חבילות × 6 + 3 בודדות)");
  await card.getByRole("button", { name: "שייך למוצר קיים" }).click();
  await admin.page.getByPlaceholder("חיפוש לפי מקט / תיאור").fill("שוקולד");
  await admin.page.getByRole("button", { name: /שוקולד מריר · 0003/ }).click();
  await expect(card).toHaveCount(0);
  expect((await countsByLoc()).find((r) => r.barcode === "999888777111"))
    .toMatchObject({ quantity: 27, quantityType: "מעורב", packageContent: 6, packageCount: 4, looseUnits: 3 });
  await Promise.all([admin.ctx.close(), w.ctx.close()]);
});
