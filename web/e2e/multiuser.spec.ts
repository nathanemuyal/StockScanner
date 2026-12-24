import { expect, test } from "@playwright/test";
import * as XLSX from "xlsx";
import { readFileSync } from "node:fs";
import {
  ADMIN, adminLogin, adminTab, expectNoScanner, countsByLoc, enterBarcode, hasFeature, listDocsRest, newUser,
  readyWorker, saveUnits, seedBase, setDocRest, setLocation, workerJoin, approveRest, getDocRest,
} from "./helpers";

test("two workers count at once; admin progress, stock lookup and export update live", async ({ browser }) => {
  await seedBase({ areas: ["מחסן א", "מחסן ב"] });
  const admin = await newUser(browser), a = await newUser(browser), b = await newUser(browser);
  await adminLogin(admin.page);
  await readyWorker(a.page, "עובד א", "area1");
  await readyWorker(b.page, "עובד ב", "area2");

  await adminTab(admin.page, "התקדמות");
  await expect(admin.page.getByText("מקטים שנספרו: 0 מתוך 4")).toBeVisible();

  await Promise.all([setLocation(a.page, "A-1"), setLocation(b.page, "B-1")]);
  await Promise.all([enterBarcode(a.page, "7290000000011"), enterBarcode(b.page, "7290000000011")]);
  await Promise.all([saveUnits(a.page, "10"), saveUnits(b.page, "5")]);
  await enterBarcode(a.page, "7290000000028");
  await saveUnits(a.page, "3");

  // progress: 2 skus of 4, per-area / per-worker tables, then live update
  await expect(admin.page.getByText("מקטים שנספרו: 2 מתוך 4 (50%)")).toBeVisible();
  const byWorker = admin.page.locator(".card", { has: admin.page.getByRole("heading", { name: "לפי עובד" }) });
  await expect(byWorker.locator("tr", { hasText: "עובד א" })).toContainText("2");
  await expect(byWorker.locator("tr", { hasText: "עובד ב" })).toContainText("1");
  await enterBarcode(b.page, "7290000000035");
  await saveUnits(b.page, "1");
  await expect(admin.page.getByText("מקטים שנספרו: 3 מתוך 4 (75%)")).toBeVisible();

  // stock lookup tab: shelf view + sku total, live
  await adminTab(admin.page, "בדיקת מלאי");
  await admin.page.getByPlaceholder("שם מדף").fill("A-1");
  await admin.page.getByPlaceholder("שם מדף").press("Enter");
  await expect(admin.page.getByRole("heading", { name: "מדף A-1" })).toBeVisible();
  await expect(admin.page.getByText("2 מקטים · 13 יחידות")).toBeVisible();
  await admin.page.getByRole("button", { name: "לפי מקט" }).click();
  await admin.page.getByPlaceholder("מקט, ברקוד או שם מוצר").fill("1001");
  await expect(admin.page.getByText('סה"כ יחידות')).toBeVisible();
  await expect(admin.page.locator("b", { hasText: /^15$/ })).toBeVisible(); // 10 + 5 across two shelves
  await expect(admin.page.getByText("נספר ב-2 מיקומים")).toBeVisible();
  await saveUnitsEdit(b.page);
  await expect(admin.page.locator("b", { hasText: /^17$/ })).toBeVisible(); // live: B edits 5 -> 7

  // workers do not see each other's shelves but a shared row is last-write-wins
  expect((await countsByLoc()).length).toBe(4);

  // export
  await adminTab(admin.page, "ייצוא");
  const downloads: { name: string; path: string }[] = [];
  admin.page.on("download", async (d) => { downloads.push({ name: d.suggestedFilename(), path: (await d.path())! }); });
  await admin.page.getByRole("button", { name: "הורד קבצי ספירה" }).click();
  await expect(admin.page.getByText("יוצאו 2 קבצים: 4 שורות ספירה")).toBeVisible();
  await expect.poll(() => downloads.length).toBe(2);
  const loc = downloads.find((d) => d.name.endsWith("_original_locations_quantities.xlsx"))!;
  const bar = downloads.find((d) => d.name.endsWith("_original_multiple_barcodes.xlsx"))!;
  expect(loc.name).toMatch(/^\d{4}-\d{2}-\d{2}_catalog_original_locations_quantities\.xlsx$|catalog/);
  expect(bar).toBeTruthy();
  const wb = XLSX.read(readFileSync(loc.path));
  expect(wb.SheetNames[0]).toBe("Sheet1");
  expect(wb.SheetNames).toEqual(["Sheet1", "סיכום", "לפי מיקום"]); // "לא מוכרים" only appears when items are open
  const rows = XLSX.utils.sheet_to_json<Record<string, string | number>>(wb.Sheets["Sheet1"], { raw: false });
  expect(Object.keys(rows[0])).toEqual(expect.arrayContaining(["מקט", "תאור", "ברקוד", "מיקום", "כמות יחידות"]));
  expect(rows).toHaveLength(4);
  const r1001 = rows.filter((r) => r["מקט"] === "1001").map((r) => `${r["מיקום"]}:${r["כמות יחידות"]}`).sort();
  expect(r1001).toEqual(["A-1:10", "B-1:7"]);
  expect(rows.find((r) => r["מקט"] === "0003")).toBeTruthy(); // leading zero survives export
  const sum = XLSX.utils.sheet_to_json<Record<string, string | number>>(wb.Sheets["סיכום"], { raw: false });
  expect(sum.find((r) => r["מקט"] === "1001" && r["מיקום"] === "סה״כ")?.["סה״כ יחידות"]).toBe("17");
  const bw = XLSX.read(readFileSync(bar.path));
  expect(Object.keys(XLSX.utils.sheet_to_json<Record<string, unknown>>(bw.Sheets[bw.SheetNames[0]], { header: 1 })[0] as object).length).toBeGreaterThan(0);

  await Promise.all([admin.ctx.close(), a.ctx.close(), b.ctx.close()]);
});

async function saveUnitsEdit(page: import("@playwright/test").Page) {
  await page.locator("li", { hasText: "חלב 3%" }).getByRole("button", { name: "עריכה" }).click();
  await saveUnits(page, "7");
}

test("admin counts from the ספירה tab like a worker", async ({ browser }) => {
  await seedBase({ areas: ["מחסן א"] });
  const admin = await newUser(browser);
  await adminLogin(admin.page);
  await adminTab(admin.page, "ספירה");
  await admin.page.getByLabel("אזור לספירה").selectOption({ label: "מחסן א" });
  await setLocation(admin.page, "A-9");
  await enterBarcode(admin.page, "7290000000042");
  await saveUnits(admin.page, "9");
  await expect(admin.page.getByText(/1004 · 9 יח'/)).toBeVisible();
  await expect.poll(async () => (await countsByLoc())[0]).toMatchObject({ sku: "1004", location: "A-9", quantity: 9, userName: "מנהל", areaId: "area1" });
  await adminTab(admin.page, "התקדמות");
  await expect(admin.page.getByText("מקטים שנספרו: 1 מתוך 4")).toBeVisible();
  // admin can edit a count from the progress tab
  admin.page.once("dialog", (d) => d.accept("11"));
  await admin.page.getByRole("button", { name: "ערוך" }).click();
  await expect.poll(async () => (await countsByLoc())[0].quantity).toBe(11);
  admin.page.once("dialog", (d) => d.accept());
  await admin.page.getByRole("button", { name: "מחק" }).click();
  await expect.poll(async () => (await countsByLoc()).length).toBe(0);
  await admin.ctx.close();
});

test("admin ties an unknown barcode to a catalog מקט right on the counting screen; no new מקטים", async ({ browser }) => {
  await seedBase({ areas: ["מחסן א"] });
  const admin = await newUser(browser);
  await adminLogin(admin.page);
  await adminTab(admin.page, "ספירה");
  await setLocation(admin.page, "A-5");
  await enterBarcode(admin.page, "5550009998887");
  await expect(admin.page.getByText("שייך אותו למקט מהקטלוג וספור")).toBeVisible();
  // a מקט that is not in the catalog cannot be used
  await admin.page.getByLabel("מקט", { exact: true }).fill("9001");
  await expect(admin.page.getByText("המקט לא קיים בקטלוג")).toBeVisible();
  await expect(admin.page.getByRole("button", { name: "שייך וספור" })).toBeDisabled();
  await expect(admin.page.getByText("צור מקט")).toHaveCount(0);
  // a catalog מקט: linked and counted without leaving the screen
  await admin.page.getByLabel("מקט", { exact: true }).fill("1001");
  await expect(admin.page.getByText("הברקוד יתווסף אליו")).toBeVisible();
  await admin.page.getByRole("button", { name: "שייך וספור" }).click();
  await saveUnits(admin.page, "2");
  await expect.poll(async () => (await getDocRest("barcodeAliases/5550009998887"))?.sku).toBe("1001");
  await expect.poll(async () => (await countsByLoc()).find((c) => c.barcode === "5550009998887")).toMatchObject({ sku: "1001", quantity: 2, location: "A-5" });
  // picking from the search works too
  await enterBarcode(admin.page, "5550001112223");
  await admin.page.getByLabel("או חפש מוצר מהקטלוג (מקט / תיאור)").fill("גבינה");
  await admin.page.getByRole("button", { name: /גבינה לבנה · 1002/ }).click();
  await saveUnits(admin.page, "3");
  await expect.poll(async () => (await getDocRest("barcodeAliases/5550001112223"))?.sku).toBe("1002");
  // the next scan of a linked code is already known
  await enterBarcode(admin.page, "5550009998887");
  await expect(admin.page.getByLabel("כמות יחידות")).toBeVisible();
  expect(await listDocsRest("unknownItems")).toHaveLength(0);
  expect(await listDocsRest("extraProducts")).toHaveLength(0);
  await admin.ctx.close();
});

test("owner adds a co-admin who can log in; non-owner cannot manage admins or reset", async ({ browser }) => {
  await seedBase();
  const owner = await newUser(browser), co = await newUser(browser);
  await adminLogin(owner.page);
  await adminTab(owner.page, "מנהלים");
  await owner.page.getByLabel("אימייל", { exact: true }).fill("co@test.local");
  await owner.page.getByLabel(/סיסמה התחלתית/).fill("coPass123");
  await owner.page.getByRole("button", { name: "צור והוסף מנהל" }).click();
  await expect(owner.page.getByText("co@test.local נוסף כמנהל")).toBeVisible();
  expect((await getDocRest("config/admins"))!.uids).toHaveLength(2);

  await adminLogin(co.page, { email: "co@test.local", password: "coPass123" });
  // catalog import, file export and the admin list are owner-only: a co-admin does not get those tabs
  for (const name of ["מנהלים", "ייצוא", "קטלוג"]) await expect(co.page.getByRole("tab", { name })).toHaveCount(0);
  await expect(co.page.getByRole("button", { name: "צור והוסף מנהל" })).toHaveCount(0);
  // co-admin has the rest of the panel
  await adminTab(co.page, "התקדמות");
  await expect(co.page.getByRole("tab", { name: "התקדמות" })).toHaveAttribute("aria-selected", "true");
  if (hasFeature("src/admin/ExportTab.tsx", /ResetSection/)) {
    await expect(co.page.getByText(/איפוס/)).toHaveCount(0);
    await adminTab(owner.page, "ייצוא");
    await expect(owner.page.getByText(/איפוס/).first()).toBeVisible();
  }

  // owner removes the co-admin -> loses access
  await adminTab(owner.page, "מנהלים");
  owner.page.once("dialog", (d) => d.accept());
  await owner.page.getByRole("button", { name: "הסר" }).click();
  await expect.poll(async () => (await getDocRest("config/admins"))!.uids.length).toBe(1);
  await Promise.all([owner.ctx.close(), co.ctx.close()]);
});

test.describe("owner reset", () => {
  test.skip(!hasFeature("src/admin/ExportTab.tsx", /ResetSection/), "reset feature (feature/cloud-web-reset-count) not in this branch yet");

  test("requires the password; wrong one refused; correct one wipes counts", async ({ browser }) => {
    await seedBase({ areas: ["מחסן א"] });
    for (const [i, sku] of ["1001", "1002"].entries())
      await setDocRest(`counts/A-1__${sku}__b${i}`, { sku, barcode: `b${i}`, description: "x", location: "A-1", areaId: "area1", uid: "w", userName: "w", quantityType: "יחידות", packageContent: 0, packageCount: 0, looseUnits: 0, quantity: 1 });
    await setDocRest("unknownItems/u1", { barcode: "1", description: "", quantity: 1, location: "A-1", areaId: null, uid: "w", userName: "w", status: "open" });
    const admin = await newUser(browser);
    await adminLogin(admin.page);
    await adminTab(admin.page, "ייצוא");
    await admin.page.getByRole("button", { name: "אפס ספירה", exact: true }).click();
    await admin.page.locator('input[type="password"]').fill("wrong-pass");
    await admin.page.getByRole("button", { name: "אפס עכשיו" }).click();
    await expect(admin.page.getByText("סיסמה שגויה")).toBeVisible();
    expect(await countsByLoc()).toHaveLength(2);
    await admin.page.locator('input[type="password"]').fill(ADMIN.password);
    await admin.page.getByRole("button", { name: "אפס עכשיו" }).click();
    await expect.poll(async () => (await countsByLoc()).length, { timeout: 30000 }).toBe(0);
    expect((await listDocsRest("resets")).length).toBe(1);
    await admin.ctx.close();
  });
});

test.describe("persistence", () => {
  test("active location is remembered after reload", async ({ browser }) => {
    test.skip(!hasFeature("src/worker/Counting.tsx", /localStorage|sessionStorage/), "remember-location feature (feature/cloud-web-remember-location) not in this branch yet");
    await seedBase({ areas: ["מחסן א"] });
    const { ctx, page } = await newUser(browser);
    await readyWorker(page, "נועה");
    await setLocation(page, "A-5");
    await page.reload();
    await expect(page.getByText("מיקום פעיל")).toBeVisible();
    await expect(page.getByText("A-5", { exact: true })).toBeVisible();
    await ctx.close();
  });

  test("worker stays logged in after reload (anonymous session persists)", async ({ browser }) => {
    await seedBase({ areas: ["מחסן א"] });
    const { ctx, page } = await newUser(browser);
    await readyWorker(page, "דורית");
    await page.reload();
    await expect(page.getByText("שלום דורית")).toBeVisible();
    await ctx.close();
  });

  test("offline: counts made offline sync after going back online", async ({ browser }) => {
    await seedBase({ areas: ["מחסן א"] });
    const { ctx, page } = await newUser(browser);
    await readyWorker(page, "אופיר");
    await setLocation(page, "A-4");
    // let the catalog + persistent cache settle before going offline
    await expect(page.getByText("נספרו במיקום (0)")).toBeVisible();
    await ctx.setOffline(true);
    await expect(page.getByText("אין חיבור - עובד במצב לא מקוון")).toBeVisible();
    await enterBarcode(page, "7290000000011");
    await saveUnits(page, "8");
    await expect(page.getByText(/1001 · 8 יח'/)).toBeVisible(); // local cache shows it immediately
    expect((await countsByLoc()).length).toBe(0); // not on the server yet
    await ctx.setOffline(false);
    await expect.poll(async () => (await countsByLoc()).length, { timeout: 30000 }).toBe(1);
    expect((await countsByLoc())[0]).toMatchObject({ sku: "1001", quantity: 8, location: "A-4" });
    await ctx.close();
  });
});
