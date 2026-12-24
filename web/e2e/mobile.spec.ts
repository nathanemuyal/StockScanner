import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  adminLogin, adminTab, approveWorker, closeScanner, countsByLoc, enterBarcode, readyWorker, saveUnits, seedBase,
  setLocation, workerJoin,
} from "./helpers";

// Phone-sized runs (touch, mobile UA). Chrome stands in for both iPhone Safari and Android Chrome here:
// it checks layout, tap targets and the full counting flow at phone sizes, not WebKit-specific behaviour.
const PHONES = {
  "iPhone 13 (390x844)": { width: 390, height: 844 },
  "small phone (320x568)": { width: 320, height: 568 },
} as const;

async function phone(browser: Browser, size: { width: number; height: number }) {
  const ctx = await browser.newContext({
    viewport: size, isMobile: true, hasTouch: true, deviceScaleFactor: 3, locale: "he-IL", acceptDownloads: true,
    userAgent: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36",
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("PAGEERROR", e.message.slice(0, 300)));
  return { ctx, page };
}

/** The page must not scroll sideways: nothing wider than the viewport. */
async function expectNoHorizontalScroll(page: Page, what: string) {
  const o = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
    dir: document.documentElement.dir,
  }));
  expect(o.dir, `${what}: RTL`).toBe("rtl");
  expect(o.sw, `${what}: horizontal overflow (scrollWidth ${o.sw} > ${o.cw})`).toBeLessThanOrEqual(o.cw + 1);
}

/** Visible buttons/inputs should be comfortable to tap (>= 36px high; WCAG minimum is 24, guideline 44). */
async function expectTappable(page: Page, what: string) {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("button, input:not([type=hidden]), select")]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; })
      .filter((e) => e.getBoundingClientRect().height < 36)
      .map((e) => `${e.tagName}:${(e.innerText || (e as HTMLInputElement).placeholder || e.getAttribute("aria-label") || "").slice(0, 20)}:${Math.round(e.getBoundingClientRect().height)}`));
  expect(small, `${what}: controls under 36px high`).toEqual([]);
}

for (const [label, size] of Object.entries(PHONES)) {
  test.describe(`phone: ${label}`, () => {
    test("join screen, approval wait and counting flow fit the screen", async ({ browser }) => {
      await seedBase({ areas: ["מחסן א"] });
      const admin = await phone(browser, { width: 1280, height: 800 });
      const w = await phone(browser, size);
      await adminLogin(admin.page);

      await w.page.goto("/join?t=e2etoken");
      await expect(w.page.getByLabel("שם מלא")).toBeVisible();
      await expectNoHorizontalScroll(w.page, "join");
      await expectTappable(w.page, "join");

      await workerJoin(w.page, "דני");
      await expectNoHorizontalScroll(w.page, "waiting for approval");

      await approveWorker(admin.page, "דני", "מחסן א");
      await expect(w.page.getByText("אזור: מחסן א")).toBeVisible();
      await expectNoHorizontalScroll(w.page, "counting screen");
      await expectTappable(w.page, "counting screen");

      await setLocation(w.page, "A-1");
      await enterBarcode(w.page, "7290000000011");
      await expect(w.page.getByText("חלב 3%")).toBeVisible();
      await expectNoHorizontalScroll(w.page, "quantity form");
      await expectTappable(w.page, "quantity form");
      // the save button is reachable by scrolling and tapping
      await w.page.getByLabel("כמות יחידות").fill("12");
      const save = w.page.getByRole("button", { name: "שמור והמשך" });
      await save.scrollIntoViewIfNeeded();
      await save.tap();
      await expect(w.page.getByText("נשמר")).toBeVisible();
      await closeScanner(w.page);
      await expect(w.page.getByText(/1001 · 12 יח'/)).toBeVisible();
      await expectNoHorizontalScroll(w.page, "counting list");

      const rows = await countsByLoc();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ sku: "1001", quantity: 12, location: "A-1", areaId: "area1" });
      await admin.ctx.close(); await w.ctx.close();
    });

    test("packages and mixed totals are usable on a phone; scanner overlay fits and closes", async ({ browser }) => {
      await seedBase({ areas: ["מחסן א"] });
      const { ctx, page } = await phone(browser, size);
      await readyWorker(page, "רוני");
      await setLocation(page, "A-1");

      await enterBarcode(page, "7290000000035");
      await page.getByRole("button", { name: "מעורב", exact: true }).click();
      await page.getByLabel("תכולת חבילה (יחידות)").fill("10");
      await page.getByLabel("כמות חבילות").fill("3");
      await page.getByLabel("יחידות בודדות").fill("5");
      await expect(page.getByText("סך הכל יחידות: 35")).toBeVisible();
      await expectNoHorizontalScroll(page, "mixed form");
      await page.getByRole("button", { name: "שמור והמשך" }).tap();
      // scanner opens automatically after save: it must fit the phone and have a reachable close button
      const close = page.getByRole("button", { name: "סגור" });
      await expect(close).toBeVisible();
      const box = await close.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(size.width + 1);
      expect(box!.y + box!.height).toBeLessThanOrEqual(size.height + 1);
      await expectNoHorizontalScroll(page, "scanner overlay");
      await close.tap();
      await expect(close).toBeHidden();
      await expect(page.getByText(/0003 · 35 יח'/)).toBeVisible();
      await ctx.close();
    });
  });
}

test.describe("phone: admin panel", () => {
  test("all admin tabs are reachable and fit a 390px screen", async ({ browser }) => {
    await seedBase({ areas: ["מחסן א", "מחסן ב"] });
    const { ctx, page } = await phone(browser, PHONES["iPhone 13 (390x844)"]);
    await adminLogin(page);
    const tabs = await page.getByRole("tab").all();
    expect(tabs.length).toBeGreaterThanOrEqual(5);
    for (const t of tabs) {
      const name = ((await t.innerText()) || "").trim();
      await t.scrollIntoViewIfNeeded();
      await t.tap();
      await expect(t, `tab ${name}`).toHaveAttribute("aria-selected", "true");
      await expectNoHorizontalScroll(page, `admin tab ${name}`);
    }
    // QR / join section on the phone
    await adminTab(page, "עובדים");
    await expectNoHorizontalScroll(page, "workers tab");
    await ctx.close();
  });
});
