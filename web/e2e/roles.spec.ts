import { expect, test } from "@playwright/test";
import {
  adminLogin, adminTab, countsByLoc, enterBarcode, getDocRest, listDocsRest, newUser, readyWorker, saveUnits, seedBase, setDocRest, setLocation,
} from "./helpers";

test("a worker made admin moves to the panel by itself after saving, and back to the worker screen when removed", async ({ browser }) => {
  const owner = await seedBase({ areas: ["מחסן א"] });
  const a = await newUser(browser), w = await newUser(browser);
  a.page.on("dialog", (d) => d.accept());
  await readyWorker(w.page, "דני"); // has an area
  const uid = (await listDocsRest("users"))[0].id;
  await setLocation(w.page, "A-1");
  await enterBarcode(w.page, "7290000000011");
  await expect(w.page.getByLabel("כמות יחידות")).toBeVisible();

  await adminLogin(a.page);
  await a.page.getByRole("button", { name: "הפוך למנהל" }).click();
  await expect(w.page.getByText("הפכת למנהל")).toBeVisible();
  await w.page.getByLabel("כמות יחידות").fill("4"); // what was open is not lost
  await w.page.getByRole("button", { name: "שמור והמשך" }).click();
  await expect(w.page.getByRole("tab", { name: "עובדים" })).toBeVisible();
  await expect.poll(countsByLoc).toMatchObject([{ uid, userName: "דני", quantity: 4 }]);
  expect((await getDocRest("areas/area1"))!.assignedUid).toBeNull();
  expect(await getDocRest(`users/${uid}`)).toMatchObject({ admin: true, areaId: null, status: "approved" });
  // the shelf goes on in the panel
  await adminTab(w.page, "ספירה");
  await expect(w.page.getByText("מיקום פעיל")).toBeVisible();

  await a.page.getByRole("button", { name: "הסר ממנהלים" }).click();
  await expect(w.page.getByText("אתה עכשיו עובד")).toBeVisible();
  await expect(w.page.getByLabel("סיסמה")).toHaveCount(0);
  await w.page.getByRole("button", { name: "הבנתי" }).click();
  await expect(w.page.getByText("אתה עכשיו עובד")).toHaveCount(0);
  expect((await getDocRest("config/admins"))!.uids).toEqual([owner]);
  await enterBarcode(w.page, "7290000000028"); // still on the shelf, counting as a worker
  await saveUnits(w.page, "2");
  await expect.poll(async () => (await countsByLoc()).length).toBe(2);

  // removing from the admins tab does the same
  await a.page.getByRole("button", { name: "הפוך למנהל" }).click();
  await expect(w.page.getByRole("tab", { name: "עובדים" })).toBeVisible();
  await adminTab(a.page, "מנהלים");
  await a.page.getByRole("button", { name: "הסר", exact: true }).click();
  await expect(w.page.getByText("אתה עכשיו עובד")).toBeVisible();

  // held for a decision: not before it is made
  await adminTab(a.page, "עובדים");
  await expect(a.page.getByRole("button", { name: "הפוך למנהל" })).toBeVisible();
  await setDocRest(`users/${uid}`, { hold: { alertId: "x", location: "A-1" } }, true);
  await expect(a.page.getByText("רק אחרי ההחלטה")).toBeVisible();
  await expect(a.page.getByRole("button", { name: "הפוך למנהל" })).toHaveCount(0);
  await Promise.all([a.ctx.close(), w.ctx.close()]);
});
