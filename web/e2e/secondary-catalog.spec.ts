import { expect, test } from "@playwright/test";
import {
  PRODUCTS, adminLogin, adminTab, catalogXlsx, countsByLoc, enterBarcode, listDocsRest, newUser, readyWorker, saveUnits,
  seedBase, setLocation,
} from "./helpers";

const file = (name: string, products: typeof PRODUCTS) => ({
  name, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: catalogXlsx(products),
});

test("secondary catalog fills in missing מקטים only, survives a main import, and can be removed", async ({ browser }) => {
  await seedBase({ areas: ["A"] });
  const admin = await newUser(browser), w = await newUser(browser);
  // the worker's catalog is loaded before the secondary one exists
  await readyWorker(w.page, "דנה");
  await setLocation(w.page, "A-1");

  await adminLogin(admin.page);
  await adminTab(admin.page, "קטלוג");
  await admin.page.getByLabel(/^קטלוג נוסף/).setInputFiles(file("second.xlsx", [
    { ...PRODUCTS[0], description: "לא אמור להופיע" }, { sku: "0777", barcode: "7290000000776", description: "קפה נמס" },
  ]));
  await admin.page.getByRole("button", { name: "אשר והעלה" }).click();
  await expect(admin.page.getByText(/הקטלוג הנוסף הועלה/)).toBeVisible();
  await expect(admin.page.getByText(/מוצרים שנשאבו ממנו: 1$/)).toBeVisible();
  await expect(admin.page.getByText(/מוצרים: 5/)).toBeVisible();

  // no reload needed on the worker's phone
  await enterBarcode(w.page, "7290000000776");
  await expect(w.page.getByText("קפה נמס")).toBeVisible();
  await saveUnits(w.page, "3");
  await expect.poll(countsByLoc).toContainEqual(expect.objectContaining({ sku: "0777", quantity: 3 }));

  // replacing the main catalog keeps the secondary; a מקט now missing from the main is drawn from it
  await admin.page.getByLabel("העלאת אקסל מקורי").setInputFiles(file("main2.xlsx", PRODUCTS.slice(1)));
  await admin.page.getByRole("button", { name: "אשר והעלה" }).click();
  await expect(admin.page.getByText(/הקטלוג הועלה \(גרסה 2, 3 מוצרים\)/)).toBeVisible();
  await expect(admin.page.getByText(/מוצרים שנשאבו ממנו: 2$/)).toBeVisible();

  admin.page.once("dialog", (d) => d.accept());
  await admin.page.getByRole("button", { name: "הסר קטלוג נוסף" }).click();
  await expect(admin.page.getByText("לא הועלה קטלוג נוסף.")).toBeVisible();
  await expect(admin.page.getByText(/מוצרים: 3/)).toBeVisible();
  await expect.poll(async () => (await listDocsRest("catalog")).length).toBe(1);

  await admin.ctx.close(); await w.ctx.close();
});
