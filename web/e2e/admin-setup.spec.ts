import { expect, test } from "@playwright/test";
import { ADMIN, JOIN_TOKEN, PRODUCTS, adminLogin, adminTab, catalogXlsx, createAuthUser, getDocRest, listDocsRest, newUser, seedBase } from "./helpers";

test.describe("admin setup", () => {
  test("login, upload catalog xlsx, show join QR", async ({ browser }) => {
    await seedBase({ catalog: false });
    const { ctx, page } = await newUser(browser);

    await page.goto("/admin");
    await page.getByLabel("אימייל").fill(ADMIN.email);
    await page.getByLabel("סיסמה").fill("wrong-password");
    await page.getByRole("button", { name: "כניסה" }).click();
    await expect(page.getByText("אימייל או סיסמה שגויים")).toBeVisible();
    await adminLogin(page);

    await adminTab(page, "קטלוג");
    await page.getByLabel("העלאת אקסל מקורי").setInputFiles({
      name: "stock.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: catalogXlsx(),
    });
    await expect(page.getByText(`stock.xlsx: ${PRODUCTS.length} מוצרים תקינים, 0 שגיאות`)).toBeVisible();
    await page.getByRole("button", { name: "אשר והעלה" }).click();
    await expect(page.getByText(/הקטלוג הועלה \(גרסה 1, 4 מוצרים\)/)).toBeVisible();
    const chunks = await listDocsRest("catalog");
    expect(chunks.flatMap((c) => c.data.products).map((p: any) => p.sku)).toContain("0003"); // leading zero kept

    await adminTab(page, "QR הצטרפות");
    await expect(page.getByAltText("QR הצטרפות")).toBeVisible();
    await expect(page.locator(".linktxt")).toContainText(`/join?t=${JOIN_TOKEN}`);

    await ctx.close();
  });

  test("regenerating the join QR changes the token and blocks the old link", async ({ browser }) => {
    await seedBase({ catalog: true });
    const admin = await newUser(browser);
    await adminLogin(admin.page);
    await adminTab(admin.page, "QR הצטרפות");
    admin.page.once("dialog", (d) => d.accept());
    await admin.page.getByRole("button", { name: "צור קוד חדש" }).click();
    await expect.poll(async () => (await getDocRest("config/join"))?.token).not.toBe(JOIN_TOKEN);

    const w = await newUser(browser);
    await w.page.goto(`/join?t=${JOIN_TOKEN}`);
    await w.page.getByLabel("שם מלא").fill("ישן");
    await w.page.getByLabel("טלפון נייד").fill("0501234567");
    await w.page.getByRole("button", { name: "הצטרף" }).click();
    await expect(w.page.getByText(/ההצטרפות נכשלה/)).toBeVisible();
    await admin.ctx.close(); await w.ctx.close();
  });

  test("non-admin account is refused the admin panel", async ({ browser }) => {
    await seedBase();
    await createAuthUser("rando@test.local", "secret123");
    const { ctx, page } = await newUser(browser);
    await page.goto("/admin");
    await page.getByLabel("אימייל").fill("rando@test.local");
    await page.getByLabel("סיסמה").fill("secret123");
    await page.getByRole("button", { name: "כניסה" }).click();
    await expect(page.getByText(/אין הרשאת מנהל/)).toBeVisible();
    await ctx.close();
  });
});
