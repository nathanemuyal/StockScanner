import { expect, test, type Page } from "@playwright/test";
import * as XLSX from "xlsx";
import { readFileSync } from "node:fs";
import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from "firebase/auth";
import { collection, connectFirestoreEmulator, doc, getFirestore, onSnapshot, setDoc } from "firebase/firestore";
import {
  adminLogin, adminTab, expectNoScanner, enterBarcode, newUser, readyWorker,
  seedBase, seedCatalog, setDocRest, setLocation, createAuthUser, type P,
} from "./helpers";
import { buildCountData, countId, unitsQuantity } from "../src/lib/counts";
import { computeStats } from "../src/admin/logic";
import type { CountDoc } from "../src/types";

/**
 * Many workers counting at the same time. Two angles:
 *  1. real browsers (UI): response time of the site under parallel use + the admin progress and the exported
 *     summary match exactly what every worker entered;
 *  2. a bigger load straight through the Firestore SDK with the app's own rules: write latency, live propagation,
 *     and the totals computed by the admin logic / Excel export match an independently computed expectation.
 */

/** All documents of a collection straight from the emulator, following page tokens (the shared helper reads one page). */
async function allDocs(col: string): Promise<{ id: string; data: Record<string, any> }[]> {
  const out: { id: string; data: Record<string, any> }[] = [];
  let token = "";
  do {
    const r = await fetch(`http://127.0.0.1:8080/v1/projects/demo-stockscanner/databases/(default)/documents/${col}?pageSize=300${token ? `&pageToken=${token}` : ""}`,
      { headers: { Authorization: "Bearer owner" } });
    const j = await r.json();
    for (const d of j.documents ?? []) out.push({ id: d.name.split("/").pop(), data: Object.fromEntries(Object.entries(d.fields ?? {}).map(([k, v]: [string, any]) => [k, "stringValue" in v ? v.stringValue : "integerValue" in v ? Number(v.integerValue) : "doubleValue" in v ? v.doubleValue : "nullValue" in v ? null : v.timestampValue ?? v])) });
    token = j.nextPageToken ?? "";
  } while (token);
  return out;
}

const pct = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
const stats = (a: number[]) => `n=${a.length} p50=${pct(a, 0.5)}ms p95=${pct(a, 0.95)}ms max=${Math.max(...a)}ms`;

const catalog = (n: number): P[] => Array.from({ length: n }, (_, i) => ({
  sku: `S${String(i + 1).padStart(3, "0")}`,
  barcode: `729${String(1000000 + i * 7).padStart(10, "0")}`,
  description: `מוצר ${i + 1}`,
}));

// ---------------------------------------------------------------------------------------------------------------
test("UI: parallel workers stay responsive and every total is exact", async ({ browser }) => {
  test.setTimeout(420_000);
  const W = Number(process.env.CONCURRENT_WORKERS ?? 10);   // browsers counting at once
  const PRODUCTS_N = 30, PER_LOC = 6, LOCS = 2;
  const prods = catalog(PRODUCTS_N);
  const areas = Array.from({ length: W }, (_, i) => `אזור ${i + 1}`);
  await seedBase({ areas });
  await seedCatalog(prods);
  // seedBase prefixes areas "A-","B-",... which only covers 26 letters: fine for W <= 26
  const letter = (w: number) => String.fromCharCode(65 + w);

  const admin = await newUser(browser);
  await adminLogin(admin.page);
  await adminTab(admin.page, "התקדמות");

  const workers = await Promise.all(Array.from({ length: W }, async (_, w) => ({ w, ...(await newUser(browser)) })));
  await Promise.all(workers.map(({ w, page }) => readyWorker(page, `עובד ${w + 1}`, `area${w + 1}`)));

  // plan: worker w counts PER_LOC products on each of LOCS shelves; quantities are deterministic
  const plan: { w: number; loc: string; sku: string; barcode: string; qty: number }[] = [];
  for (let w = 0; w < W; w++) for (let l = 0; l < LOCS; l++) for (let p = 0; p < PER_LOC; p++) {
    const prod = prods[(w * 3 + l * 7 + p) % PRODUCTS_N];
    plan.push({ w, loc: `${letter(w)}-${l + 1}`, sku: prod.sku, barcode: prod.barcode, qty: (w + 1) * 10 + l * 3 + p + 1 });
  }

  const saveMs: number[] = [], lookupMs: number[] = [];
  const run = async ({ w, page }: { w: number; page: Page }) => {
    for (let l = 0; l < LOCS; l++) {
      if (l > 0) await page.getByRole("button", { name: "סיים מיקום" }).click();
      await setLocation(page, `${letter(w)}-${l + 1}`);
      let done = 0;
      for (const row of plan.filter((r) => r.w === w && r.loc === `${letter(w)}-${l + 1}`)) {
        let t = Date.now();
        await enterBarcode(page, row.barcode);
        await expect(page.getByLabel("כמות יחידות")).toBeVisible();
        lookupMs.push(Date.now() - t);
        await page.getByLabel("כמות יחידות").fill(String(row.qty));
        t = Date.now();
        await page.getByRole("button", { name: "שמור והמשך" }).click();
        // the toast is gone after 2.5s and a loaded test machine can miss it: wait for the shelf list to grow instead
        done++;
        await expect(page.getByRole("heading", { name: `נספרו במיקום (${done})` })).toBeVisible({ timeout: 20_000 });
        saveMs.push(Date.now() - t);
        await expectNoScanner(page);
      }
    }
  };
  const started = Date.now();
  await Promise.all(workers.map(run));
  const total = Date.now() - started;
  console.log(`UI ${W} workers x ${PER_LOC * LOCS} counts in ${(total / 1000).toFixed(1)}s | barcode->form ${stats(lookupMs)} | save->confirmed ${stats(saveMs)}`);

  // responsiveness: a single action must never feel stuck even with all workers active
  expect(pct(saveMs, 0.95), "p95 save latency").toBeLessThan(3000);
  expect(pct(lookupMs, 0.95), "p95 barcode lookup latency").toBeLessThan(3000);

  // ---- stored data: exactly the plan, nothing lost, nothing duplicated, nothing attributed to the wrong worker
  // the screen shows a count at once (offline-first); the server confirms a moment later
  await expect.poll(async () => (await allDocs("counts")).length, { timeout: 30_000, message: "all counts reach the server" }).toBe(plan.length);
  const stored = await allDocs("counts");
  expect(stored).toHaveLength(plan.length);
  const byKey = new Map(stored.map((c) => [`${c.data.location}|${c.data.sku}`, c.data]));
  for (const r of plan) {
    const d = byKey.get(`${r.loc}|${r.sku}`);
    expect(d, `${r.loc} ${r.sku} stored`).toBeTruthy();
    expect(d!.quantity, `${r.loc} ${r.sku} quantity`).toBe(r.qty);
    expect(d!.userName).toBe(`עובד ${r.w + 1}`);
  }

  // ---- admin progress screen (live listeners) shows the same numbers
  const distinctSkus = new Set(plan.map((r) => r.sku)).size;
  await expect(admin.page.getByText(new RegExp(`מקטים שנספרו: ${distinctSkus} מתוך ${PRODUCTS_N}`))).toBeVisible({ timeout: 30_000 });
  const byWorker = admin.page.locator(".card", { has: admin.page.getByRole("heading", { name: "לפי עובד" }) });
  for (let w = 0; w < W; w++) {
    const mine = plan.filter((r) => r.w === w);
    const row = byWorker.locator("tr", { has: admin.page.locator("td:first-child", { hasText: new RegExp(`^עובד ${w + 1}$`) }) });
    await expect(row.locator("td").nth(1)).toHaveText(String(new Set(mine.map((r) => r.sku)).size)); // distinct מקטים
    await expect(row.locator("td").nth(2)).toHaveText(String(mine.length));                        // lines
  }

  // ---- exported summary: every row and every per-SKU total
  await adminTab(admin.page, "ייצוא");
  const files: { name: string; path: string }[] = [];
  admin.page.on("download", async (d) => { files.push({ name: d.suggestedFilename(), path: (await d.path())! }); });
  await admin.page.getByRole("button", { name: "הורד קבצי ספירה" }).click();
  await expect(admin.page.getByText(`יוצאו 2 קבצים: ${plan.length} שורות ספירה`)).toBeVisible();
  await expect.poll(() => files.length).toBe(2);
  const loc = files.find((f) => f.name.endsWith("_original_locations_quantities.xlsx"))!;
  const wb = XLSX.read(readFileSync(loc.path));
  const rows = XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets["Sheet1"], { raw: false });
  expect(rows).toHaveLength(plan.length);
  for (const r of plan) {
    const hit = rows.find((x) => x["מקט"] === r.sku && x["מיקום"] === r.loc);
    expect(hit?.["כמות יחידות"], `export ${r.loc} ${r.sku}`).toBe(String(r.qty));
  }
  const sum = XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets["סיכום"], { raw: false });
  const expectedTotals = new Map<string, number>();
  for (const r of plan) expectedTotals.set(r.sku, (expectedTotals.get(r.sku) ?? 0) + r.qty);
  for (const [sku, qty] of expectedTotals) {
    expect(sum.find((x) => x["מקט"] === sku && x["מיקום"] === "סה״כ")?.["סה״כ יחידות"], `total ${sku}`).toBe(String(qty));
  }

  await Promise.all([admin.ctx.close(), ...workers.map((x) => x.ctx.close())]);
});

// ---------------------------------------------------------------------------------------------------------------
test("SDK load: many workers x many counts, live propagation, exact totals, same-row conflict", async () => {
  test.setTimeout(300_000);
  const W = Number(process.env.LOAD_WORKERS ?? 20), PER = Number(process.env.LOAD_COUNTS ?? 50);
  const think = () => new Promise((r) => setTimeout(r, 30 + Math.random() * 90)); // a person needs a moment between scans
  const prods = catalog(200);
  await seedBase({ areas: [] });
  await seedCatalog(prods);

  // each simulated phone: its own app instance, its own anonymous-like account, approved without an area
  const mk = async (name: string) => {
    const email = `${name}@load.local`, password = "loadpass1";
    const uid = await createAuthUser(email, password);
    await setDocRest(`users/${uid}`, { name, phone: "0501111111", status: "approved", areaId: null, joinToken: "x" });
    const app = initializeApp({ apiKey: "demo-key", projectId: "demo-stockscanner" }, name);
    const auth = getAuth(app); connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    const db = getFirestore(app); connectFirestoreEmulator(db, "127.0.0.1", 8080);
    await signInWithEmailAndPassword(auth, email, password);
    return { uid, name, db };
  };
  const clients = await Promise.all(Array.from({ length: W }, (_, w) => mk(`w${w + 1}`)));

  // a live admin-style listener: how long until a write becomes visible to someone else
  const seen = new Map<string, number>();
  const watcher = await mk("watcher");
  const unsub = onSnapshot(collection(watcher.db, "counts"), (s) => s.docChanges().forEach((c) => { if (c.type !== "removed" && !seen.has(c.doc.id)) seen.set(c.doc.id, Date.now()); }), (e) => console.log("watcher error", e.message));

  const expected = new Map<string, { w: number; loc: string; sku: string; qty: number }>();
  const writeMs: number[] = [], sentAt = new Map<string, number>();
  const t0 = Date.now();
  await Promise.all(clients.map(async (c, w) => {
    for (let i = 0; i < PER; i++) {
      const prod = prods[(w * 5 + i) % prods.length];
      const loc = `L${String(w + 1).padStart(2, "0")}-${Math.floor(i / 10) + 1}`;
      const qty = 1 + ((w * 31 + i * 17) % 97);
      const id = countId(loc, prod.sku, prod.barcode);
      expected.set(id, { w, loc, sku: prod.sku, qty });
      const data = buildCountData({ sku: prod.sku, barcode: prod.barcode, description: prod.description, location: loc, areaId: null, uid: c.uid, userName: c.name }, unitsQuantity(qty));
      const t = Date.now(); sentAt.set(id, t);
      await setDoc(doc(c.db, "counts", id), data);
      writeMs.push(Date.now() - t);
      await think();
    }
  }));
  const writeTotal = Date.now() - t0;

  // everything reaches the live listener
  await expect.poll(() => seen.size, { timeout: 60_000 }).toBe(expected.size);
  const lag = [...expected.keys()].map((id) => Math.max(0, seen.get(id)! - sentAt.get(id)!));
  console.log(`SDK ${W} workers x ${PER} = ${expected.size} counts in ${(writeTotal / 1000).toFixed(1)}s (${Math.round(expected.size / (writeTotal / 1000))}/s) | write ${stats(writeMs)} | visible to others ${stats(lag)}`);
  expect(pct(writeMs, 0.95), "p95 write latency").toBeLessThan(2000);
  // this burst is ~40x the pace of real people (123 writes/s); only guard against the live feed stalling altogether
  expect(pct(lag, 0.95), "p95 live-feed lag in the burst").toBeLessThan(30_000);

  // ---- totals: stored == expected, admin statistics == expected, export == expected
  const stored = await allDocs("counts");
  expect(stored).toHaveLength(expected.size);
  const docs = stored.map((s) => ({ ...s.data, id: s.id })) as unknown as (CountDoc & { id: string })[];
  for (const d of docs) {
    const e = expected.get(d.id)!;
    expect(e, `unexpected doc ${d.id}`).toBeTruthy();
    expect([d.sku, d.location, d.quantity, d.userName]).toEqual([e.sku, e.loc, e.qty, `w${e.w + 1}`]);
  }
  const s = computeStats(docs, []);
  expect(s.lines).toBe(expected.size);
  expect(s.skus).toBe(new Set([...expected.values()].map((e) => e.sku)).size);
  for (let w = 0; w < W; w++) {
    const mine = [...expected.values()].filter((e) => e.w === w);
    const row = s.byWorker.find((x) => x.label === `w${w + 1}`)!;
    expect([row.lines, row.skus]).toEqual([mine.length, new Set(mine.map((e) => e.sku)).size]);
  }
  const { buildLocationsQuantitiesWorkbook } = await import("../src/lib/excel");
  const wb = XLSX.read(buildLocationsQuantitiesWorkbook(docs), { type: "array" });
  const sum = XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets["סיכום"], { raw: false });
  const totals = new Map<string, number>();
  for (const e of expected.values()) totals.set(e.sku, (totals.get(e.sku) ?? 0) + e.qty);
  for (const [sku, qty] of totals) expect(sum.find((x) => x["מקט"] === sku && x["מיקום"] === "סה״כ")?.["סה״כ יחידות"], `total ${sku}`).toBe(String(qty));
  expect(XLSX.utils.sheet_to_json(wb.Sheets["Sheet1"])).toHaveLength(expected.size);

  // ---- conflict: everybody saves the very same row (location + מקט + ברקוד) at the same moment.
  // Documented behaviour is last-write-wins on ONE row: never two rows, never a mixed-up document.
  const prod = prods[0], loc = "SHARED-1", id = countId(loc, prod.sku, prod.barcode);
  const contenders = clients.slice(0, 10);
  await Promise.all(contenders.map((c, i) => setDoc(doc(c.db, "counts", id),
    buildCountData({ sku: prod.sku, barcode: prod.barcode, description: prod.description, location: loc, areaId: null, uid: c.uid, userName: c.name }, unitsQuantity(100 + i)))));
  const shared = (await allDocs("counts")).map((c) => c.data).filter((c) => c.location === loc);
  expect(shared).toHaveLength(1);
  const winnerIdx = contenders.findIndex((c) => c.uid === shared[0].uid);
  expect(winnerIdx).toBeGreaterThanOrEqual(0);
  expect(shared[0].quantity).toBe(100 + winnerIdx); // quantity and author always belong to the same write
  expect(shared[0].userName).toBe(contenders[winnerIdx].name);

  // ---- realistic pace: everybody scans an item every ~2s (about 3x faster than a person really does)
  const paced = new Map<string, number>(), pacedLag: number[] = [];
  for (let i = 0; i < 12; i++) {
    await Promise.all(clients.map(async (c, w) => {
      const prod = prods[(w * 5 + 100 + i) % prods.length], loc = `P${String(w + 1).padStart(2, "0")}-1`;
      const id = countId(loc, prod.sku, prod.barcode);
      await new Promise((r) => setTimeout(r, Math.random() * 1500));
      paced.set(id, Date.now());
      await setDoc(doc(c.db, "counts", id), buildCountData({ sku: prod.sku, barcode: prod.barcode, description: prod.description, location: loc, areaId: null, uid: c.uid, userName: c.name }, unitsQuantity(1 + i)));
    }));
    await new Promise((r) => setTimeout(r, 500));
  }
  await expect.poll(() => [...paced.keys()].filter((id) => seen.has(id)).length, { timeout: 30_000 }).toBe(paced.size);
  for (const [id, t] of paced) pacedLag.push(Math.max(0, seen.get(id)! - t));
  unsub();
  console.log(`SDK realistic pace: ${paced.size} counts, visible to others ${stats(pacedLag)}`);
  expect(pct(pacedLag, 0.95), "p95 time until other devices see a count at a realistic pace").toBeLessThan(3000);
});
