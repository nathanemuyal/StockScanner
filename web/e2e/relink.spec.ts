import { expect, test } from "@playwright/test";
import { enterBarcode, getDocRest, newUser, readyWorker, seedBase, setLocation } from "./helpers";

test("the owner changes the מקט of any barcode, one of the Excel too, and cancels; a worker already counting follows at once", async ({ browser }) => {
  await seedBase();
  const a = await newUser(browser), w = await newUser(browser);
  const { page } = a;
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error("no camera")); });
  await page.setViewportSize({ width: 375, height: 700 });
  page.on("dialog", (d) => d.accept());
  await page.goto("/admin");
  await page.getByLabel("אימייל").fill("admin@test.local");
  await page.getByLabel("סיסמה").fill("secret123");
  await page.getByRole("button", { name: "כניסה" }).click();
  await readyWorker(w.page, "דני", null);
  await setLocation(w.page, "A-1");

  const box = page.getByRole("dialog", { name: "זיהוי מוצר" });
  const scan = async (code: string) => {
    await page.getByRole("button", { name: /זיהוי מוצר|סרוק עוד/ }).last().click();
    await page.getByPlaceholder("קוד", { exact: true }).fill(code);
    await page.getByRole("button", { name: "אישור" }).click();
  };
  const pickSku = async (sku: string) => {
    await box.getByPlaceholder("חיפוש לפי מקט / תיאור").fill(sku);
    await box.getByRole("button", { name: `· ${sku}` }).click();
  };
  const workerSees = async (name: string, code = "999999") => {
    await enterBarcode(w.page, code);
    await expect(w.page.getByLabel("כמות יחידות")).toBeVisible();
    await expect(w.page.getByText(name).first()).toBeVisible();
    await w.page.getByRole("button", { name: "ביטול" }).click();
  };
  const sku = async () => (await getDocRest("barcodeAliases/999999"))?.sku;

  // a barcode of the Excel
  await scan("7290000000011");
  await expect(box.getByRole("heading", { name: "חלב 3%" })).toBeVisible();
  await expect(box.getByRole("button", { name: /בטל|החזר/ })).toHaveCount(0);
  await workerSees("חלב 3%", "7290000000011");
  await box.getByRole("button", { name: "שנה מקט" }).click();
  await pickSku("1004");
  await expect(box.getByText("המקט שונה לכל העובדים")).toBeVisible();
  await expect(box.getByRole("heading", { name: "מים מינרליים" })).toBeVisible();
  await expect.poll(async () => await getDocRest("barcodeAliases/7290000000011")).toMatchObject({ sku: "1004", over: true });
  await w.page.waitForTimeout(1000);
  await workerSees("מים מינרליים", "7290000000011");
  await w.page.reload(); // and after a fresh start
  await workerSees("מים מינרליים", "7290000000011");
  await page.reload();
  await scan("7290000000011");
  await expect(box.getByText("המקט שונה ידנית. באקסל: 1001")).toBeVisible();
  await page.screenshot({ path: "test-results/change-sku.png" });
  await box.getByRole("button", { name: "החזר למקט שבאקסל" }).click();
  await expect(box.getByRole("heading", { name: "חלב 3%" })).toBeVisible();
  await w.page.waitForTimeout(1000);
  await workerSees("חלב 3%", "7290000000011");

  await scan("999999");
  await box.getByRole("button", { name: "שייך למקט קיים" }).click();
  await pickSku("1002");
  await expect.poll(sku).toBe("1002");
  await workerSees("גבינה לבנה");

  await scan("999999");
  await expect(box.getByText("הברקוד שויך ידנית")).toBeVisible();
  await page.screenshot({ path: "test-results/relink.png" });
  await box.getByRole("button", { name: "שנה מקט" }).click();
  await pickSku("1004");
  await expect(box.getByText("המקט שונה לכל העובדים")).toBeVisible();
  await expect(box.getByRole("heading", { name: "מים מינרליים" })).toBeVisible();
  await expect.poll(sku).toBe("1004");
  await w.page.waitForTimeout(1000);
  await workerSees("מים מינרליים");

  await box.getByRole("button", { name: "בטל שיוך" }).click();
  await expect(box.getByText("השיוך בוטל")).toBeVisible();
  await expect.poll(sku).toBe("");
  await scan("999999");
  await expect(box.getByText("הברקוד לא נמצא בקטלוג")).toBeVisible();
  await w.page.waitForTimeout(1000);
  await enterBarcode(w.page, "999999");
  await expect(w.page.getByRole("button", { name: "שלח למנהל" })).toBeVisible();

  // still cancelled when the panel loads everything from the start
  await page.reload();
  await scan("999999");
  await expect(box.getByText("הברקוד לא נמצא בקטלוג")).toBeVisible();
  await Promise.all([a.ctx.close(), w.ctx.close()]);
});
