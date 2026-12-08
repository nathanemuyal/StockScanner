import { expect, test } from "@playwright/test";
import {
  adminLogin, adminTab, approveRest, approveWorker, closeScanner, countsByLoc, enterBarcode, getDocRest, listDocsRest,
  newUser, readyWorker, saveUnits, seedBase, setDocRest, setLocation, workerJoin,
} from "./helpers";

test.describe("worker join and approval", () => {
  test("assigned mode: join, pending, admin approves + assigns area, worker sees counting screen", async ({ browser }) => {
    await seedBase({ areas: ["מחסן א", "מחסן ב"] });
    const admin = await newUser(browser), w = await newUser(browser);
    await adminLogin(admin.page);
    await workerJoin(w.page, "דני");

    await approveWorker(admin.page, "דני");
    // approved but no area yet
    await expect(w.page.getByText("ממתין לשיוך אזור מהמנהל")).toBeVisible();
    await admin.page.getByLabel("אזור").selectOption({ label: "מחסן א" });
    await expect(w.page.getByText("אזור: מחסן א")).toBeVisible();
    await expect(w.page.getByText("שלום דני")).toBeVisible();
    await expect(w.page.getByRole("button", { name: "סרוק מיקום" })).toBeVisible();
    await admin.ctx.close(); await w.ctx.close();
  });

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

  test("self mode: worker picks an area, it is taken for others, can be released", async ({ browser }) => {
    await seedBase({ areaMode: "self", areas: ["מחסן א", "מחסן ב"] });
    const a = await newUser(browser), b = await newUser(browser);
    await workerJoin(a.page, "אבי"); await approveRest("אבי", null);
    await workerJoin(b.page, "בני"); await approveRest("בני", null);
    await expect(a.page.getByRole("heading", { name: "בחר אזור" })).toBeVisible();
    await a.page.getByRole("button", { name: "מחסן א" }).click();
    await expect(a.page.getByText("אזור: מחסן א")).toBeVisible();
    await expect(b.page.getByRole("button", { name: "מחסן א (תפוס)" })).toBeDisabled();
    await b.page.getByRole("button", { name: "מחסן ב" }).click();
    await expect(b.page.getByText("אזור: מחסן ב")).toBeVisible();
    await a.page.getByRole("button", { name: "שחרר אזור" }).click();
    await expect(a.page.getByRole("heading", { name: "בחר אזור" })).toBeVisible();
    await expect(b.page.getByText("אזור: מחסן ב")).toBeVisible();
    await a.ctx.close(); await b.ctx.close();
  });

  test("pending and blocked workers cannot count", async ({ browser }) => {
    await seedBase({ areas: ["מחסן א"] });
    const admin = await newUser(browser), w = await newUser(browser);
    await adminLogin(admin.page);
    await workerJoin(w.page, "גדי");
    // pending: no counting UI at all
    await expect(w.page.getByRole("button", { name: "סרוק מיקום" })).toHaveCount(0);
    await adminTab(admin.page, "עובדים");
    const card = admin.page.locator(".card", { has: admin.page.getByRole("heading", { name: "גדי" }) });
    await card.getByRole("button", { name: "חסום" }).click();
    await expect(w.page.getByText("הגישה שלך נחסמה")).toBeVisible();
    // unblock -> approved, then block an approved worker with an area
    await card.getByRole("button", { name: "בטל חסימה" }).click();
    await card.getByLabel("אזור").selectOption({ label: "מחסן א" });
    await expect(w.page.getByText("אזור: מחסן א")).toBeVisible();
    await card.getByRole("button", { name: "חסום" }).click();
    await expect(w.page.getByText("הגישה שלך נחסמה")).toBeVisible();
    expect((await getDocRest("areas/area1"))!.assignedUid).toBeNull();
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
    await closeScanner(page);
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
    await closeScanner(page);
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

  test("a location outside the area asks for confirmation", async ({ browser }) => {
    await seedBase({ areas: ["מחסן א"] });
    const { ctx, page } = await newUser(browser);
    await readyWorker(page, "שרון");
    await page.getByPlaceholder("או הקלד מיקום").fill("B-7");
    await page.getByRole("button", { name: "אישור" }).click();
    await expect(page.getByText("מחוץ לאזור שלך")).toBeVisible();
    await page.getByRole("button", { name: "ביטול" }).click();
    await expect(page.getByText("מיקום פעיל")).toHaveCount(0);
    await page.getByPlaceholder("או הקלד מיקום").fill("B-7");
    await page.getByRole("button", { name: "אישור" }).click();
    await page.getByRole("button", { name: "המשך", exact: true }).click();
    await expect(page.getByText("מיקום פעיל")).toBeVisible();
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

  test("unknown barcode goes to admin, who links it to a product", async ({ browser }) => {
    await seedBase({ areas: ["מחסן א"] });
    const admin = await newUser(browser), w = await newUser(browser);
    await readyWorker(w.page, "יעל");
    await setLocation(w.page, "A-3");
    await enterBarcode(w.page, "999888777666");
    await expect(w.page.getByText("ברקוד לא נמצא בקטלוג — נשלח למנהל")).toBeVisible();
    await w.page.getByLabel("תיאור (אופציונלי)").fill("בקבוק מסתורי");
    await w.page.getByLabel("כמות (יחידות)").fill("7");
    await w.page.getByRole("button", { name: "שלח למנהל" }).click();
    await closeScanner(w.page);
    await expect(w.page.getByText("ממתינים למנהל (1)")).toBeVisible();

    await adminLogin(admin.page);
    await adminTab(admin.page, "לא מוכרים");
    const card = admin.page.locator(".card", { hasText: "999888777666" });
    await expect(card).toContainText("בקבוק מסתורי");
    await expect(card).toContainText("כמות: 7");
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

  test("admin can reject an unknown item or add it as a new product", async ({ browser }) => {
    await seedBase({ areas: ["מחסן א"] });
    const admin = await newUser(browser);
    await setDocRest("unknownItems/u1", { barcode: "111", description: "אחד", quantity: 1, location: "A-1", areaId: "area1", uid: "w", userName: "w", status: "open" });
    await setDocRest("unknownItems/u2", { barcode: "222", description: "שניים", quantity: 2, location: "A-1", areaId: "area1", uid: "w", userName: "w", status: "open" });
    await adminLogin(admin.page);
    await adminTab(admin.page, "לא מוכרים");
    await admin.page.locator(".card", { hasText: "111" }).getByRole("button", { name: "דחה" }).click();
    await expect.poll(async () => (await getDocRest("unknownItems/u1"))!.status).toBe("rejected");
    await admin.page.locator(".card", { hasText: "222" }).getByRole("button", { name: "הוסף כמוצר חדש" }).click();
    await admin.page.getByLabel("מקט").fill("5555");
    await admin.page.getByLabel("תיאור").fill("מוצר חדש");
    await admin.page.getByRole("button", { name: "הוסף", exact: true }).click();
    await expect.poll(async () => (await getDocRest("extraProducts/5555"))?.barcode).toBe("222");
    expect((await listDocsRest("counts")).some((c) => c.data.sku === "5555" && c.data.quantity === 2)).toBe(true);
    await admin.ctx.close();
  });
});

async function ctx_close(...us: { ctx: { close(): Promise<void> } }[]) { for (const u of us) await u.ctx.close(); }
