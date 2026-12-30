import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { adminLogin, adminTab, getDocRest, listDocsRest, newUser, seedBase, setDocRest } from "./helpers";

const DB = "http://127.0.0.1:8080/v1/projects/demo-stockscanner/databases/(default)/documents/";
const del = (path: string) => fetch(DB + path, { method: "DELETE", headers: { Authorization: "Bearer owner" } });
const count = (quantity: number) => ({ uid: "w1", userName: "דנה", areaId: null, location: "A-1", sku: "1001", barcode: "7290000000011",
  description: "אקריליק", quantity, quantityType: "יחידות", createdAt: new Date("2026-12-30T10:00:00Z"), updatedAt: new Date("2026-12-30T10:00:00Z") });
const IMAGE = "data:image/jpeg;base64," + "A".repeat(150_000);

async function seed() {
  await seedBase({ areas: ["אזור א"] });
  await setDocRest("counts/c1", count(7));
  await setDocRest("counts/c2", count(8));
  await setDocRest("unknownItems/u1", { uid: "w1", userName: "דנה", areaId: null, location: "A-1", barcode: "999", description: "", quantity: 3, status: "open", image: IMAGE, createdAt: new Date() });
  await setDocRest("barcodeAliases/555", { sku: "1001", createdAt: new Date("2026-12-01T10:00:00Z") });
  await setDocRest("users/w1", { name: "דנה", phone: "0501234567", status: "approved", areaId: null, joinToken: "secret-token" });
}
async function download(page: Page) {
  const [f] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "הורד גיבוי עכשיו" }).click()]);
  return (await f.path())!;
}

test("what was deleted comes back from the file, and what is there now is not replaced", async ({ browser }) => {
  await seed();
  const { ctx, page } = await newUser(browser);
  await adminLogin(page);
  await adminTab(page, "ייצוא");
  const path = await download(page);
  await expect(page.getByText("הגיבוי ירד: 2 ספירות ו-1 פריטים לא מוכרים.")).toBeVisible();
  const text = readFileSync(path, "utf8");
  expect(text).toContain(IMAGE);
  expect(text).not.toContain("secret-token");

  const before = await getDocRest("counts/c1");
  await del("counts/c1"); await del("unknownItems/u1"); await del("barcodeAliases/555"); await del("areas/area1");
  await setDocRest("counts/c2", count(99)); // counted again after the backup

  let asked = "";
  page.once("dialog", (d) => { asked = d.message(); void d.dismiss(); });
  await page.getByLabel("קובץ גיבוי").setInputFiles(path);
  await expect.poll(() => asked).toContain("1 ספירות, 1 פריטים לא מוכרים, 1 שיוכי ברקודים, 1 אזורים");
  expect(await getDocRest("counts/c1")).toBeNull(); // not confirmed

  await expect(page.getByRole("button", { name: "שחזר מקובץ" })).toBeEnabled();
  page.once("dialog", (d) => d.accept());
  await page.getByLabel("קובץ גיבוי").setInputFiles(path);
  await expect(page.getByText("שוחזרו 4 רשומות.")).toBeVisible();
  expect(before?.updatedAt).toBe("2026-12-30T10:00:00Z");
  expect(await getDocRest("counts/c1")).toEqual(before);
  expect((await getDocRest("counts/c2"))?.quantity).toBe(99);
  expect((await getDocRest("unknownItems/u1"))?.image).toBe(IMAGE);
  expect((await getDocRest("barcodeAliases/555"))?.sku).toBe("1001");
  expect((await getDocRest("areas/area1"))?.name).toBe("אזור א");

  await page.getByLabel("קובץ גיבוי").setInputFiles(path);
  await expect(page.getByText("לא חסר כלום")).toBeVisible();
  await page.getByLabel("קובץ גיבוי").setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(page.getByText("זה לא קובץ גיבוי של האפליקציה")).toBeVisible();
  await ctx.close();
});

test("without the server: no partial file, and a reset with a backup deletes nothing", async ({ browser }) => {
  await seed();
  const { ctx, page } = await newUser(browser);
  await adminLogin(page);
  await adminTab(page, "ייצוא");
  await download(page); // the device now holds the data, which must not be taken for the whole
  let files = 0;
  page.on("download", () => { files++; });
  await ctx.setOffline(true);
  await page.getByRole("button", { name: "הורד גיבוי עכשיו" }).click();
  await expect(page.getByText("אין תשובה מהשרת")).toBeVisible();
  await page.getByRole("button", { name: "הורד קבצי ספירה" }).click();
  await expect(page.getByText("הייצוא נכשל")).toBeVisible();
  expect(files).toBe(0);
  await ctx.setOffline(false);
  // sign-in answers, the database does not (like a used-up quota)
  await page.route(/127\.0\.0\.1:8080|localhost:8080/, (r) => r.abort());
  await page.getByRole("button", { name: "אפס ספירה", exact: true }).click();
  await page.getByLabel("סיסמת המנהל הראשי").fill("secret123");
  await page.getByRole("button", { name: "אפס עכשיו" }).click();
  await expect(page.getByText(/האיפוס נכשל/)).toBeVisible({ timeout: 40_000 });
  await page.unroute(/127\.0\.0\.1:8080|localhost:8080/);
  await page.waitForTimeout(3000);
  expect((await listDocsRest("counts")).length).toBe(2);
  expect(files).toBe(0);
  await ctx.close();
});

test("once a day by itself on a computer, not again after a reload", async ({ browser }) => {
  await seed();
  const { ctx, page } = await newUser(browser);
  await page.addInitScript(() => localStorage.setItem("autoBackupInTests", "1"));
  const files: string[] = [];
  page.on("download", (d) => { files.push(d.suggestedFilename()); });
  await adminLogin(page);
  await expect.poll(() => files.length, { timeout: 30_000 }).toBe(1);
  expect(files[0]).toMatch(/^גיבוי_ספירה_\d{4}-\d\d-\d\d_\d{4}\.json$/);
  await adminTab(page, "ייצוא");
  await expect(page.getByText("גיבוי אחרון במכשיר הזה")).toBeVisible();
  await page.reload();
  await page.waitForTimeout(18_000);
  expect(files.length).toBe(1);
  await ctx.close();
});
