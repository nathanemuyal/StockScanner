import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

const PROJECT = "demo-stockscanner";
const FS = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;
const AUTH = "http://127.0.0.1:9099";

export const ADMIN = { email: "admin@test.local", password: "secret123" };
export const JOIN_TOKEN = "e2etoken";

/** true when the app source (relative to web/) matches: lets specs for not-yet-merged features skip. */
export const hasFeature = (file: string, re: RegExp) => re.test(readFileSync(file, "utf8"));

// ---- Firestore REST (header "Bearer owner" bypasses the rules in the emulator) ----
type V = null | boolean | number | string | Date | V[] | { [k: string]: V };
function enc(v: V): unknown {
  if (v === null) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === "string") return { stringValue: v };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } };
}
function dec(f: any): any {
  if ("stringValue" in f) return f.stringValue;
  if ("integerValue" in f) return Number(f.integerValue);
  if ("doubleValue" in f) return f.doubleValue;
  if ("booleanValue" in f) return f.booleanValue;
  if ("nullValue" in f) return null;
  if ("arrayValue" in f) return (f.arrayValue.values ?? []).map(dec);
  if ("mapValue" in f) return Object.fromEntries(Object.entries(f.mapValue.fields ?? {}).map(([k, x]) => [k, dec(x)]));
  return f.timestampValue ?? null;
}
const H = { Authorization: "Bearer owner", "Content-Type": "application/json" };

export async function setDocRest(path: string, data: Record<string, V>, merge = false) {
  const mask = merge ? "?" + Object.keys(data).map((k) => `updateMask.fieldPaths=${k}`).join("&") : "";
  const r = await fetch(`${FS}/${path}${mask}`, {
    method: "PATCH", headers: H,
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, enc(v)])) }),
  });
  if (!r.ok) throw new Error(`seed ${path}: ${r.status} ${await r.text()}`);
}
export async function getDocRest(path: string): Promise<Record<string, any> | null> {
  const r = await fetch(`${FS}/${path}`, { headers: H });
  if (r.status === 404) return null;
  return Object.fromEntries(Object.entries((await r.json()).fields ?? {}).map(([k, v]) => [k, dec(v)]));
}
export async function listDocsRest(col: string): Promise<{ id: string; data: Record<string, any> }[]> {
  const r = await fetch(`${FS}/${col}?pageSize=300`, { headers: H });
  const j = await r.json();
  return (j.documents ?? []).map((d: any) => ({
    id: d.name.split("/").pop(),
    data: Object.fromEntries(Object.entries(d.fields ?? {}).map(([k, v]) => [k, dec(v)])),
  }));
}

export async function clearAll() {
  await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: "DELETE" });
}

export async function createAuthUser(email: string, password: string): Promise<string> {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  if (!r.ok) throw new Error(await r.text());
  return (await r.json()).localId;
}

// ---- catalog ----
export interface P { sku: string; barcode: string; description: string; location?: string }
export const PRODUCTS: P[] = [
  { sku: "1001", barcode: "7290000000011", description: "חלב 3%" },
  { sku: "1002", barcode: "7290000000028", description: "גבינה לבנה" },
  { sku: "0003", barcode: "7290000000035", description: "שוקולד מריר" },
  { sku: "1004", barcode: "7290000000042", description: "מים מינרליים" },
];

export function catalogXlsx(products: P[] = PRODUCTS): Buffer {
  const ws = XLSX.utils.aoa_to_sheet([["מקט", "תאור", "ברקוד", "מיקום"], ...products.map((p) => [p.sku, p.description, p.barcode, p.location ?? ""])]);
  // keep מקט as text so leading zeros survive
  products.forEach((_, i) => { ws[`A${i + 2}`] = { t: "s", v: products[i].sku }; ws[`C${i + 2}`] = { t: "s", v: products[i].barcode }; });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
  return Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
}

export async function seedCatalog(products: P[] = PRODUCTS, fileName = "catalog.xlsx") {
  await setDocRest("catalog/0", {
    idx: 0, version: 1,
    products: products.map((p) => ({ sku: p.sku, barcode: p.barcode, description: p.description, location: p.location ?? "", extra: {} })),
  });
  await setDocRest("config/settings", { catalogVersion: 1, catalogChunks: 1, catalogFileName: fileName });
}

/** Fresh emulator state: owner admin account + config. Returns the admin uid. */
export async function seedBase(opts: { areaMode?: "assigned" | "self"; catalog?: boolean; areas?: string[] } = {}) {
  await clearAll();
  const uid = await createAuthUser(ADMIN.email, ADMIN.password);
  await setDocRest("config/admins", { uids: [uid], owner: uid, members: { [uid]: { email: ADMIN.email, addedAt: "x" } } });
  await setDocRest("config/join", { token: JOIN_TOKEN });
  await setDocRest("config/settings", { areaMode: opts.areaMode ?? "assigned" });
  if (opts.catalog !== false) {
    await seedCatalog();
    await setDocRest("config/settings", { areaMode: opts.areaMode ?? "assigned", catalogVersion: 1, catalogChunks: 1, catalogFileName: "catalog.xlsx" });
  }
  for (const [i, name] of (opts.areas ?? []).entries()) {
    await setDocRest(`areas/area${i + 1}`, { name, locationPrefixes: [`${String.fromCharCode(65 + i)}-`], assignedUid: null });
  }
  return uid;
}

// ---- browser helpers ----
export async function newUser(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ acceptDownloads: true, locale: "he-IL" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("PAGEERROR", e.message.slice(0, 300)));
  return { ctx, page };
}

export async function adminLogin(page: Page, creds = ADMIN) {
  await page.goto("/admin");
  await page.getByLabel("אימייל").fill(creds.email);
  await page.getByLabel("סיסמה").fill(creds.password);
  await page.getByRole("button", { name: "כניסה" }).click();
  await expect(page.getByRole("tab", { name: "עובדים" })).toBeVisible();
}
export const adminTab = (page: Page, name: string) => page.getByRole("tab", { name: name, exact: false }).click();

export async function workerJoin(page: Page, name: string, phone = "0501234567") {
  await page.goto(`/join?t=${JOIN_TOKEN}`);
  await page.getByLabel("שם מלא").fill(name);
  await page.getByLabel("טלפון נייד").fill(phone);
  await page.getByRole("button", { name: "הצטרף" }).click();
  await expect(page.getByText(`שלום ${name}, ממתין לאישור המנהל`)).toBeVisible();
}

/** Approve a pending worker on the admin "עובדים" tab (optionally assigning an area). */
export async function approveWorker(admin: Page, name: string, area?: string) {
  await adminTab(admin, "עובדים");
  const card = admin.locator(".card", { has: admin.getByRole("heading", { name }) });
  await card.getByRole("button", { name: "אשר" }).click();
  if (area) await card.getByLabel("אזור").selectOption({ label: area });
  await expect(card.getByText("מאושר")).toBeVisible();
}

/** Counting screen: set location by manual entry. */
export async function setLocation(page: Page, loc: string) {
  await page.getByPlaceholder("או הקלד מיקום").fill(loc);
  await page.getByRole("button", { name: "אישור" }).click();
  await expect(page.getByText("מיקום פעיל")).toBeVisible();
}
export async function enterBarcode(page: Page, code: string) {
  await page.getByPlaceholder("או הקלד ברקוד").fill(code);
  await page.getByRole("button", { name: "אישור" }).click();
}
/** After saving a product the camera must stay closed: the screen is back on the shelf, ready for the next action. */
/** A small real JPEG as the product photo the worker must take before sending an item to the admin. */
export async function attachPhoto(page: Page) {
  await page.locator('input[type="file"][capture]').setInputFiles("tests/fixtures/precision/label_upside_down_7290019629528.jpg");
  await expect(page.getByAltText("תמונת המוצר")).toBeVisible();
}

export async function expectNoScanner(page: Page) {
  await expect(page.getByRole("button", { name: "סרוק מוצר" })).toBeVisible();
  await expect(page.getByRole("button", { name: "סגור" })).toHaveCount(0);
}
export async function saveUnits(page: Page, qty: string) {
  await page.getByLabel("כמות יחידות").fill(qty);
  await page.getByRole("button", { name: "שמור והמשך" }).click();
  await expect(page.getByText("נשמר")).toBeVisible();
  await expectNoScanner(page);
}

/** Suggest another product name in the open quantity form: dedicated button, name, second confirmation. */
export async function suggestName(page: Page, name: string) {
  await page.getByRole("button", { name: "המלץ על שינוי שם" }).click();
  await page.getByLabel("השם שאתה ממליץ").fill(name);
  await page.getByRole("button", { name: "המשך לאישור" }).click();
  await page.getByRole("button", { name: "כן, אני בטוח" }).click();
}

/** Approve a worker straight through Firestore (fast path for specs that are not about approval). */
export async function approveRest(name: string, areaId: string | null = "area1") {
  const u = (await listDocsRest("users")).find((x) => x.data.name === name);
  if (!u) throw new Error(`no user ${name}`);
  await setDocRest(`users/${u.id}`, { status: "approved", areaId }, true);
  if (areaId) {
    await setDocRest(`areas/${areaId}`, { assignedUid: u.id }, true);
  }
  return u.id;
}
/** Join + REST approval; leaves the worker on the counting screen. */
export async function readyWorker(page: Page, name: string, areaId: string | null = "area1") {
  await workerJoin(page, name);
  await approveRest(name, areaId);
  await expect(page.getByText(`שלום ${name}`)).toBeVisible();
}
export const countsByLoc = async () => (await listDocsRest("counts")).map((c) => c.data);
