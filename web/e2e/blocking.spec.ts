import { expect, test, type Page } from "@playwright/test";
import {
  adminLogin, countsByLoc, createAuthUser, enterBarcode, getDocRest, listDocsRest, newUser, readyWorker, saveUnits, seedBase, setDocRest,
  setLocation, workerJoin,
} from "./helpers";

const cardOf = (p: Page, name: string) => p.locator(".card", { has: p.getByRole("heading", { name }) });

test("blocking asks first, frees the shelf, keeps saved counts and warns about unsent ones", async ({ browser }) => {
  await seedBase();
  const a = await newUser(browser), w = await newUser(browser);
  await readyWorker(w.page, "דני", null);
  await setLocation(w.page, "A-1");
  await enterBarcode(w.page, "7290000000011"); await saveUnits(w.page, "4");
  await expect.poll(async () => (await getDocRest("shelfLocks/A-1"))?.userName).toBe("דני");
  await expect.poll(async () => (await countsByLoc()).length).toBe(1);
  await expect(w.page.getByText("ממתינות לשליחה")).toHaveCount(0); // the first one was sent
  await w.ctx.setOffline(true);
  await enterBarcode(w.page, "7290000000028"); await saveUnits(w.page, "5");
  await expect(w.page.getByText("1 ספירות ממתינות לשליחה")).toBeVisible();

  await adminLogin(a.page);
  a.page.once("dialog", (d) => d.dismiss());
  await cardOf(a.page, "דני").getByRole("button", { name: "חסום" }).click();
  await a.page.waitForTimeout(500);
  expect((await listDocsRest("users"))[0].data.status).toBe("approved"); // not confirmed
  a.page.once("dialog", (d) => d.accept());
  await cardOf(a.page, "דני").getByRole("button", { name: "חסום" }).click();
  await expect.poll(async () => (await listDocsRest("users"))[0].data.status).toBe("blocked");
  expect(await getDocRest("shelfLocks/A-1")).toBeNull();

  await w.ctx.setOffline(false);
  await expect(w.page.getByText("הגישה שלך נחסמה")).toBeVisible({ timeout: 40_000 });
  await expect(w.page.getByText("לא נקלטו")).toBeVisible();
  expect(await countsByLoc()).toMatchObject([{ sku: "1001", quantity: 4 }]);
  await Promise.all([a.ctx.close(), w.ctx.close()]);
});

test("the owner's block is lifted only by the owner; a blocked phone number is marked when it joins again", async ({ browser }) => {
  const owner = await seedBase();
  const co = await createAuthUser("co@test.local", "secret123");
  await setDocRest("config/admins", { uids: [owner, co], owner, members: {} });
  const a = await newUser(browser), c = await newUser(browser), w = await newUser(browser), again = await newUser(browser);
  for (const x of [a, c]) x.page.on("dialog", (d) => d.accept());
  await readyWorker(w.page, "דני", null);
  await adminLogin(a.page);
  await adminLogin(c.page, { email: "co@test.local", password: "secret123" });
  const mine = cardOf(a.page, "דני"), theirs = cardOf(c.page, "דני");

  // a co-admin's own block: the co-admin can lift it
  await theirs.getByRole("button", { name: "חסום" }).click();
  await theirs.getByRole("button", { name: "בטל חסימה" }).click();
  await expect(w.page.getByText("שלום דני")).toBeVisible();

  await mine.getByRole("button", { name: "חסום" }).click();
  await expect(theirs.getByText("נחסם על ידי המנהל הראשי")).toBeVisible();
  await expect(theirs.getByRole("button")).toHaveCount(0);
  await expect(w.page.getByText("הגישה שלך נחסמה")).toBeVisible();
  await expect(w.page.getByText("לא נקלטו")).toHaveCount(0); // nothing was waiting to be sent

  await workerJoin(again.page, "דניאל"); // same phone number
  await expect(cardOf(c.page, "דניאל").getByText("שייך לעובד חסום")).toBeVisible();

  await mine.getByRole("button", { name: "בטל חסימה" }).click();
  await expect(w.page.getByText("שלום דני")).toBeVisible();
  await expect(cardOf(c.page, "דניאל").getByText("שייך לעובד חסום")).toHaveCount(0);
  await Promise.all([a, c, w, again].map((x) => x.ctx.close()));
});
