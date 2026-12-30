import { expect, test, type Page } from "@playwright/test";
import { adminLogin, adminTab, enterBarcode, newUser, readyWorker, seedBase, setDocRest, setLocation } from "./helpers";

// The free plan has a daily limit of reads: these keep the expensive listeners from coming back.

const ts = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
/** An alias with a real createdAt (setDocRest has no timestamps). */
async function alias(barcode: string, sku: string, at: number) {
  await fetch(`http://127.0.0.1:8080/v1/projects/demo-stockscanner/databases/(default)/documents/barcodeAliases/${barcode}`, {
    method: "PATCH", headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
    body: JSON.stringify({ fields: { barcode: { stringValue: barcode }, sku: { stringValue: sku }, createdAt: { timestampValue: ts(at) } } }),
  });
}
/** What the page asked the server to listen to. */
function listens(page: Page): string[] {
  const out: string[] = [];
  page.on("request", (r) => { if (/Listen\/channel/.test(r.url())) out.push(decodeURIComponent((r.postData() ?? "").replace(/\+/g, " "))); });
  return out;
}

test("opening the admin panel reads neither all counts nor the unknown items; the numbers still show", async ({ browser }) => {
  await seedBase();
  const w = await newUser(browser);
  await readyWorker(w.page, "דנה", null);
  await setLocation(w.page, "A-1");
  await enterBarcode(w.page, "7290000000011");
  await w.page.getByLabel("כמות יחידות").fill("3");
  await w.page.getByRole("button", { name: "שמור והמשך" }).click();
  await expect(w.page.getByText("נספרו במיקום (1)")).toBeVisible();
  await setDocRest("unknownItems/u1", { barcode: "111", description: "", quantity: 1, location: "A-1", areaId: null, uid: "w", userName: "w", status: "open" });
  await setDocRest("unknownItems/u2", { barcode: "222", description: "", quantity: 1, location: "A-1", areaId: null, uid: "w", userName: "w", status: "rejected" });

  const { ctx, page } = await newUser(browser);
  const asked = listens(page);
  await adminLogin(page);
  await expect(page.getByText("ספירות של העובד (1)")).toBeVisible();
  await expect(page.locator(".rail").getByRole("tab", { name: "לא מוכרים" }).locator(".badge")).toHaveText("1");
  expect(asked.join("\n")).toContain('"users"');
  expect(asked.join("\n")).not.toContain('"counts"');
  expect(asked.join("\n")).not.toContain('"unknownItems"');

  // the rows of a worker, only when opened
  await page.getByText("ספירות של העובד (1)").click();
  await expect(page.getByText("(1001)")).toBeVisible();

  await adminTab(page, "לא מוכרים");
  await expect(page.getByText("111")).toBeVisible();
  await expect(page.getByText("222")).toHaveCount(0);
  await page.getByText("הצג גם טופלו").click();
  await expect(page.getByText("222")).toBeVisible();
  await ctx.close(); await w.ctx.close();
});

test("links kept on the phone: a changed, a new and a deleted one are all picked up at the next start", async ({ browser }) => {
  await seedBase();
  await alias("555001", "1001", 1); await alias("555002", "1002", 2);
  const { ctx, page } = await newUser(browser);
  await readyWorker(page, "דנה", null);
  await setLocation(page, "A-1");
  const expectProduct = async (code: string, name: string | null) => {
    await enterBarcode(page, code);
    if (!name) return expect(page.getByText("ברקוד לא נמצא בקטלוג")).toBeVisible();
    await expect(page.locator(".card", { hasText: "סך הכל יחידות" }).getByText(name)).toBeVisible();
    await page.getByRole("button", { name: "ביטול", exact: true }).click();
  };
  await expectProduct("555001", "חלב 3%");
  await page.goto("about:blank"); // app closed: nothing is listening
  await alias("555001", "0003", 3); await alias("555003", "1004", 4);
  await page.goto("/");
  await expectProduct("555001", "שוקולד מריר");
  await expectProduct("555002", "גבינה לבנה");
  await expectProduct("555003", "מים מינרליים");
  await page.goto("about:blank");
  await fetch("http://127.0.0.1:8080/v1/projects/demo-stockscanner/databases/(default)/documents/barcodeAliases/555002", { method: "DELETE", headers: { Authorization: "Bearer owner" } });
  await page.goto("/");
  await expectProduct("555002", null);
  await ctx.close();
});

test("the quota is used up: the admin still sees the unknown items and the numbers this device holds", async ({ browser }) => {
  await seedBase();
  for (const b of ["111", "222"]) {
    await setDocRest(`unknownItems/u${b}`, { barcode: b, description: "", quantity: 1, location: "A-1", areaId: null, uid: "w", userName: "w", status: "open" });
  }
  const { ctx, page } = await newUser(browser);
  await adminLogin(page);
  await adminTab(page, "לא מוכרים");
  await expect(page.getByText("222")).toBeVisible();
  let refused = 0;
  await page.route(/runAggregationQuery/, (r) => { refused++; return r.fulfill({ status: 429, json: [{ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded." } }] }); });
  await page.reload();
  await expect(page.locator(".rail").getByRole("tab", { name: "לא מוכרים" }).locator(".badge")).toHaveText("2");
  expect(refused).toBeGreaterThan(0);
  await adminTab(page, "לא מוכרים");
  await expect(page.getByText("222")).toBeVisible();
  await ctx.close();
});

test("the day's quota is used up: the shelf says so and counting goes on", async ({ browser }) => {
  await seedBase();
  const { ctx, page } = await newUser(browser);
  await readyWorker(page, "דנה", null);
  await page.route(/documents:(batchGet|commit)/, (r) => r.fulfill({ status: 429, json: { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded." } } }));
  await page.getByPlaceholder("או הקלד מיקום").fill("A-1");
  await page.getByPlaceholder("או הקלד מיקום").press("Enter");
  await expect(page.getByText(/נגמרה המכסה היומית/)).toBeVisible({ timeout: 60_000 });
  await enterBarcode(page, "7290000000011");
  await expect(page.getByLabel("כמות יחידות")).toBeVisible();
  await ctx.close();
});
