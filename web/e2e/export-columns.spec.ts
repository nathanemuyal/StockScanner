import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import * as XLSX from "xlsx";
import { adminLogin, adminTab, countsByLoc, expectNoScanner, enterBarcode, newUser, readyWorker, saveUnits, seedBase, setLocation, suggestName } from "./helpers";

// Export columns for every quantity type, counted through the real UI and read back from the downloaded file:
// סוג כמות | תכולת אריזה | כמות אריזות | יחידות בודדות | כמות יחידות (סה"כ).
test("exported Excel has package content / package count / loose units / total for units, packages and mixed", async ({ browser }) => {
  await seedBase({ areas: ["מחסן א"] });
  const admin = await newUser(browser), w = await newUser(browser);
  await adminLogin(admin.page);
  await readyWorker(w.page, "רוני");
  await setLocation(w.page, "A-1");

  // units: 12
  await enterBarcode(w.page, "7290000000011");
  await saveUnits(w.page, "12");
  // packages: 6 x 4 = 24
  await enterBarcode(w.page, "7290000000028");
  await w.page.getByRole("button", { name: "אריזות", exact: true }).click();
  await w.page.getByLabel("תכולת חבילה (יחידות)").fill("6");
  await w.page.getByLabel("כמות חבילות").fill("4");
  await w.page.getByRole("button", { name: "שמור והמשך" }).click();
  await expectNoScanner(w.page);
  // mixed: 10 x 3 + 5 = 35
  await enterBarcode(w.page, "7290000000035");
  await w.page.getByRole("button", { name: "מעורב", exact: true }).click();
  await w.page.getByLabel("תכולת חבילה (יחידות)").fill("10");
  await w.page.getByLabel("כמות חבילות").fill("3");
  await w.page.getByLabel("יחידות בודדות").fill("5");
  await w.page.getByRole("button", { name: "שמור והמשך" }).click();
  await expectNoScanner(w.page);
  await expect(w.page.getByText(/0003 · 35 יח'/)).toBeVisible();

  await adminTab(admin.page, "ייצוא");
  const files: { name: string; path: string }[] = [];
  admin.page.on("download", async (d) => { files.push({ name: d.suggestedFilename(), path: (await d.path())! }); });
  await admin.page.getByRole("button", { name: "הורד קבצי ספירה" }).click();
  await expect.poll(() => files.length).toBe(2);
  const loc = files.find((f) => f.name.endsWith("_original_locations_quantities.xlsx"))!;

  const wb = XLSX.read(readFileSync(loc.path));
  const aoa = XLSX.utils.sheet_to_json<string[]>(wb.Sheets["Sheet1"], { header: 1, raw: true, defval: "" });
  expect(aoa[0]).toEqual(["מקט", "תאור", "ברקוד", "מיקום", "סוג כמות", "תכולת אריזה", "כמות אריזות", "יחידות בודדות", "כמות יחידות", "נספר בתאריך", "הערה"]);
  const bySku = Object.fromEntries(aoa.slice(1).map((r) => [r[0], r.slice(4, 9)]));
  expect(bySku["1001"]).toEqual(["יחידות", "0", "0", "12", "12"]);
  expect(bySku["1002"]).toEqual(["אריזות", "6", "4", "0", "24"]);
  expect(bySku["0003"]).toEqual(["מעורב", "10", "3", "5", "35"]);
  // total column always = content*packages + loose
  for (const r of aoa.slice(1)) {
    const [type, content, pk, loose, total] = r.slice(4, 9).map((x, i) => (i === 0 ? x : Number(x)));
    expect(total, String(r[0])).toBe(type === "יחידות" ? loose : (content as number) * (pk as number) + (type === "מעורב" ? (loose as number) : 0));
  }
  const sum = XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets["סיכום"], { raw: false });
  expect(sum.find((r) => r["מקט"] === "0003" && r["מיקום"] === "סה״כ")?.["סה״כ יחידות"]).toBe("35");
  await admin.ctx.close(); await w.ctx.close();
});

test("a worker's suggested product name reaches the admin live and the export, and survives another count", async ({ browser }) => {
  await seedBase();
  const admin = await newUser(browser), w = await newUser(browser);
  await adminLogin(admin.page);
  await adminTab(admin.page, "התקדמות");
  await readyWorker(w.page, "רוני", null);
  await setLocation(w.page, "A-1");
  await enterBarcode(w.page, "7290000000035");
  // started and not approved: nothing is saved until the worker decides
  await w.page.getByRole("button", { name: "המלץ על שינוי שם" }).click();
  await expect(w.page.getByRole("button", { name: "המשך לאישור" })).toBeDisabled();
  await w.page.getByLabel("השם שאתה ממליץ").fill("טעות");
  await w.page.getByRole("button", { name: "המשך לאישור" }).click();
  await expect(w.page.getByText("רגע, בטוח שצריך לשנות את השם?")).toBeVisible();
  await w.page.getByLabel("כמות יחידות").fill("5");
  await w.page.getByRole("button", { name: "שמור והמשך" }).click();
  await expect(w.page.getByText("יש לאשר או לבטל אותה לפני השמירה")).toBeVisible();
  expect(await countsByLoc()).toEqual([]);
  await w.page.getByRole("button", { name: "בטל המלצה" }).click();
  await suggestName(w.page, "שוקולד מריר 70% 100 גרם");
  await saveUnits(w.page, "5");
  await expect(admin.page.getByText("המלצות לשינוי שם (1)")).toBeVisible();
  await expect(admin.page.getByText("שוקולד מריר 70% 100 גרם")).toBeVisible();

  // counted again: the suggestion is there to keep or clear
  await enterBarcode(w.page, "7290000000035");
  await expect(w.page.getByText("המלצה לשינוי שם: שוקולד מריר 70% 100 גרם")).toBeVisible();
  await saveUnits(w.page, "6");
  await expect.poll(countsByLoc).toMatchObject([{ sku: "0003", quantity: 6, description: "שוקולד מריר", nameNote: "שוקולד מריר 70% 100 גרם", nameNoteBy: "רוני" }]);

  await adminTab(admin.page, "ייצוא");
  const files: { name: string; path: string }[] = [];
  admin.page.on("download", async (d) => { files.push({ name: d.suggestedFilename(), path: (await d.path())! }); });
  await admin.page.getByRole("button", { name: "הורד קבצי ספירה" }).click();
  await expect.poll(() => files.length).toBe(2);
  const wb = XLSX.read(readFileSync(files.find((f) => f.name.includes("locations"))!.path));
  const rows = XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets["Sheet1"], { raw: false });
  expect(rows[0]).toMatchObject({ "תאור": "שוקולד מריר", "הערה": "המלצה לשינוי שם: שוקולד מריר 70% 100 גרם (רוני)" });

  await enterBarcode(w.page, "7290000000035");
  await w.page.getByRole("button", { name: "הסר המלצה" }).click();
  await saveUnits(w.page, "6");
  await expect.poll(async () => (await countsByLoc())[0].nameNote).toBeUndefined();
  await admin.ctx.close(); await w.ctx.close();
});
