import { expect, test, type Page } from "@playwright/test";
import bwipjs from "bwip-js";
import { adminLogin, countsByLoc, createAuthUser, getDocRest, listDocsRest, newUser, PRODUCTS, seedBase, seedCatalog, setDocRest } from "./helpers";

const type = async (page: Page, code: string) => {
  await page.getByPlaceholder("קוד", { exact: true }).fill(code);
  await page.getByRole("button", { name: "אישור" }).click();
};

test("the owner scans a barcode and sees the product, and can link an unknown one; nothing is counted", async ({ browser }) => {
  const owner = await seedBase();
  await seedCatalog([...PRODUCTS, { sku: "2001", barcode: "7290019629528", description: "מוצר מהתמונה", location: "B-7" }]);
  const { ctx, page } = await newUser(browser);
  // no camera: the scanner then offers typing the code, next to taking a photo
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error("no camera")); });
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto("/admin");
  await page.getByLabel("אימייל").fill("admin@test.local");
  await page.getByLabel("סיסמה").fill("secret123");
  await page.getByRole("button", { name: "כניסה" }).click();

  await page.getByRole("button", { name: "זיהוי מוצר" }).click();
  const photo = await bwipjs.toBuffer({ bcid: "ean13", text: "7290019629528", scale: 4, includetext: true, padding: 20, backgroundcolor: "FFFFFF" });
  await page.locator('input[type="file"][capture]').setInputFiles({ name: "barcode.png", mimeType: "image/png", buffer: photo });
  const box = page.getByRole("dialog", { name: "זיהוי מוצר" });
  await expect(box.getByRole("heading", { name: "מוצר מהתמונה" })).toBeVisible();
  await expect(box.getByText("2001")).toBeVisible();
  await page.screenshot({ path: "test-results/product-scan.png" });
  // the page behind the window is covered (unlike behind an alert)
  expect(await page.evaluate(() => !!document.elementFromPoint(10, 10)?.closest(".popup-backdrop"))).toBe(true);

  // linked after the catalog was loaded
  await setDocRest("barcodeAliases/5550001", { barcode: "5550001", sku: "0003" });
  await box.getByRole("button", { name: "סרוק עוד" }).click();
  await type(page, "5550001");
  await expect(box.getByRole("heading", { name: "שוקולד מריר" })).toBeVisible();
  await box.getByRole("button", { name: "סרוק עוד" }).click();
  await type(page, "999999");
  await expect(box.getByText("הברקוד לא נמצא בקטלוג")).toBeVisible();
  // the owner ties it to a catalog מקט on the spot; there is no way to make a new one
  await box.getByRole("button", { name: "שייך למקט קיים" }).click();
  await box.getByPlaceholder("חיפוש לפי מקט / תיאור").fill("9001");
  await expect(box.getByRole("button", { name: /9001/ })).toHaveCount(0);
  await box.getByPlaceholder("חיפוש לפי מקט / תיאור").fill("1002");
  page.once("dialog", (d) => d.dismiss());
  await box.getByRole("button", { name: "גבינה לבנה · 1002" }).click();
  expect(await getDocRest("barcodeAliases/999999")).toBeNull(); // not confirmed: nothing saved
  page.once("dialog", (d) => d.accept());
  await page.screenshot({ path: "test-results/link.png" });
  await box.getByRole("button", { name: "גבינה לבנה · 1002" }).click();
  await expect(box.getByText("הברקוד שויך למוצר")).toBeVisible();
  await expect(box.getByRole("heading", { name: "גבינה לבנה" })).toBeVisible();
  await expect.poll(async () => (await getDocRest("barcodeAliases/999999"))?.sku).toBe("1002");
  await box.getByRole("button", { name: "סרוק עוד" }).click();
  await type(page, "999999"); // known from now on
  await expect(box.getByRole("heading", { name: "גבינה לבנה" })).toBeVisible();
  await expect(box.getByText("הברקוד שויך למוצר")).toHaveCount(0);
  await box.getByRole("button", { name: "סגור" }).click();
  await expect(box).toHaveCount(0);
  expect(await countsByLoc()).toEqual([]);
  expect(await listDocsRest("unknownItems")).toEqual([]);

  // a co-admin does not get it
  const co = await createAuthUser("co@test.local", "secret123");
  await setDocRest("config/admins", { uids: [owner, co], owner, members: {} });
  const b = await newUser(browser);
  await adminLogin(b.page, { email: "co@test.local", password: "secret123" });
  await b.page.waitForTimeout(1000);
  await expect(b.page.getByRole("button", { name: "זיהוי מוצר" })).toHaveCount(0);
  await Promise.all([ctx.close(), b.ctx.close()]);
});
