import { expect, test } from "@playwright/test";
import {
  PRODUCTS, adminLogin, adminTab, catalogXlsx, countsByLoc, enterBarcode, getDocRest, newUser, readyWorker, saveUnits,
  seedBase, setLocation,
} from "./helpers";

test.describe("manual מקט (owner adds a product missing from the Excel)", () => {
  test("validates, is counted by a worker at once, and survives a new Excel import", async ({ browser }) => {
    await seedBase({ areas: ["A"] });
    const admin = await newUser(browser), w = await newUser(browser);
    // the worker's catalog is loaded before the מקט exists
    await readyWorker(w.page, "דנה");
    await setLocation(w.page, "A-1");

    await adminLogin(admin.page);
    await adminTab(admin.page, "קטלוג");
    const form = admin.page.locator("form", { has: admin.page.getByRole("heading", { name: "הוסף מקט" }) });
    const fill = async (sku: string, barcodes = "", description = "") => {
      await form.getByLabel(/^מקט/).fill(sku);
      await form.getByLabel(/^תאור/).fill(description);
      await form.getByLabel(/^ברקודים/).fill(barcodes);
      await expect(form.getByRole("button", { name: "הוסף מקט" })).toBeEnabled(); // catalog loaded
      await form.getByRole("button", { name: "הוסף מקט" }).click();
    };

    await fill("1001");
    await expect(form.getByText("המקט 1001 כבר קיים בקטלוג")).toBeVisible();
    await fill("2001", PRODUCTS[1].barcode);
    await expect(form.getByText(`הברקוד ${PRODUCTS[1].barcode} כבר משויך למקט 1002`)).toBeVisible();
    await fill("02001", "7290000000101, 7290000000102", "קפה טורקי");
    await expect(form.getByText("המקט 02001 נוסף לקטלוג")).toBeVisible();
    await expect(admin.page.getByRole("cell", { name: "קפה טורקי" })).toBeVisible();
    expect(await getDocRest("extraProducts/02001")).toMatchObject({ sku: "02001", barcode: "7290000000101", manual: true });

    // the worker scans the second barcode of the new מקט without reloading
    await enterBarcode(w.page, "7290000000102");
    await expect(w.page.getByText("קפה טורקי")).toBeVisible();
    await saveUnits(w.page, "3");
    await expect.poll(countsByLoc).toContainEqual(expect.objectContaining({ sku: "02001", barcode: "7290000000102", quantity: 3 }));

    // a new Excel import keeps the manual מקט
    await admin.page.getByLabel("העלאת אקסל מקורי").setInputFiles({
      name: "new.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: catalogXlsx(PRODUCTS.slice(0, 2)),
    });
    await admin.page.getByRole("button", { name: "אשר והעלה" }).click();
    await expect(admin.page.getByText(/הקטלוג הועלה \(גרסה 2, 2 מוצרים\)/)).toBeVisible();
    await expect(admin.page.getByText(/מוצרים: 3/)).toBeVisible();
    await expect(admin.page.getByRole("cell", { name: "קפה טורקי" })).toBeVisible();
    expect(await getDocRest("extraProducts/02001")).not.toBeNull();

    await admin.ctx.close(); await w.ctx.close();
  });
});
