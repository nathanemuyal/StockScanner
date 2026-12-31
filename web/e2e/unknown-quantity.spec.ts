import { expect, test } from "@playwright/test";
import { adminLogin, adminTab, countsByLoc, getDocRest, newUser, seedBase, setDocRest } from "./helpers";

test("the admin corrects the quantity of an unknown item; linking it counts the corrected one", async ({ browser }) => {
  await seedBase();
  await setDocRest("unknownItems/x1", { barcode: "999888777666", description: "קופסה כחולה", quantity: 7, location: "A-3", areaId: null,
    uid: "u1", userName: "יעל", status: "open" });
  const { ctx, page } = await newUser(browser);
  await adminLogin(page); await adminTab(page, "לא מוכרים");
  const card = page.locator(".card", { hasText: "999888777666" });

  // the form opens with what the worker sent; 0 and cancel change nothing
  await card.getByRole("button", { name: "תקן כמות" }).click();
  await expect(card.getByLabel("כמות יחידות")).toHaveValue("7");
  await card.getByLabel("כמות יחידות").fill("0");
  await card.getByRole("button", { name: "שמור כמות" }).click();
  await expect(card.getByText("הכמות חייבת להיות גדולה מ-0")).toBeVisible();
  await card.getByRole("button", { name: "ביטול" }).click();
  expect((await getDocRest("unknownItems/x1"))!.quantity).toBe(7);

  await card.getByRole("button", { name: "תקן כמות" }).click();
  await card.getByRole("button", { name: "מעורב" }).click();
  await card.getByLabel("תכולת חבילה (יחידות)").fill("6");
  await card.getByLabel("כמות חבילות").fill("4");
  await card.getByLabel("יחידות בודדות").fill("3");
  await page.screenshot({ path: "test-results/fix-quantity.png" });
  await card.getByRole("button", { name: "שמור כמות" }).click();
  await expect(card.getByText("כמות: 27 (4 חבילות × 6 + 3 בודדות) (תוקן, העובד שלח 7)")).toBeVisible();
  await page.screenshot({ path: "test-results/fixed-quantity.png" });

  // corrected again: still says what the worker sent
  await card.getByRole("button", { name: "תקן כמות" }).click();
  await expect(card.getByLabel("כמות חבילות")).toHaveValue("4");
  await card.getByLabel("כמות חבילות").fill("5");
  await card.getByRole("button", { name: "שמור כמות" }).click();
  await expect(card.getByText(/כמות: 33 .*העובד שלח 7/)).toBeVisible();
  expect(await getDocRest("unknownItems/x1")).toMatchObject({ status: "open", quantity: 33, sentQuantity: 7, userName: "יעל" });

  await card.getByRole("button", { name: "שייך למוצר קיים" }).click();
  await page.getByPlaceholder("חיפוש לפי מקט / תיאור").fill("שוקולד");
  await page.getByRole("button", { name: /שוקולד מריר/ }).click();
  await expect(page.getByText("אין פריטים לא מוכרים.")).toBeVisible();
  expect((await countsByLoc())[0]).toMatchObject({ sku: "0003", location: "A-3", quantity: 33, quantityType: "מעורב", packageContent: 6, packageCount: 5, looseUnits: 3 });
  await ctx.close();
});
