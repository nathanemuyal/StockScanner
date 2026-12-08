import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import {
  assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { arrayRemove, arrayUnion, deleteDoc, deleteField, doc, getDoc, setDoc, serverTimestamp, updateDoc } from "firebase/firestore";

let env: RulesTestEnvironment;
const TOKEN = "tok123";

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? "127.0.0.1:8080").split(":");
  env = await initializeTestEnvironment({
    projectId: "demo-stockscanner",
    firestore: { rules: readFileSync("firestore.rules", "utf8"), host, port: Number(port) },
  });
});
afterAll(async () => { await env?.cleanup(); });

async function seed(areaMode: "assigned" | "self" = "assigned") {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "config/admins"), { uids: ["admin"] });
    await setDoc(doc(db, "config/settings"), { joinToken: TOKEN, areaMode, catalogVersion: 1, catalogChunks: 1 });
    await setDoc(doc(db, "areas/a1"), { name: "A", locationPrefixes: ["A"], assignedUid: null });
    await setDoc(doc(db, "areas/a2"), { name: "B", locationPrefixes: ["B"], assignedUid: "other" });
    await setDoc(doc(db, "users/w1"), { name: "w", phone: "1", status: "approved", areaId: "a1", joinToken: TOKEN });
    await setDoc(doc(db, "users/p1"), { name: "p", phone: "2", status: "pending", areaId: null, joinToken: TOKEN });
    await setDoc(doc(db, "catalog/0"), { idx: 0, version: 1, products: [] });
  });
}
const as = (uid: string) => env.authenticatedContext(uid).firestore();
const countData = (uid: string, areaId: string | null) => ({
  sku: "1", barcode: "1", description: "", location: "A-1", areaId, uid, userName: "w",
  quantityType: "יחידות", packageContent: 0, packageCount: 0, looseUnits: 5, quantity: 5,
  updatedAt: serverTimestamp(),
});

describe("users", () => {
  beforeEach(() => seed());
  const newUser = (token: string, status = "pending") =>
    ({ name: "n", phone: "1", status, areaId: null, joinToken: token, createdAt: serverTimestamp() });

  it("creates pending user with right token", async () => {
    await assertSucceeds(setDoc(doc(as("new1"), "users/new1"), newUser(TOKEN)));
  });
  it("rejects wrong token", async () => {
    await assertFails(setDoc(doc(as("new1"), "users/new1"), newUser("bad")));
  });
  it("rejects creating as approved or for another uid or unauthenticated", async () => {
    await assertFails(setDoc(doc(as("new1"), "users/new1"), newUser(TOKEN, "approved")));
    await assertFails(setDoc(doc(as("new1"), "users/other"), newUser(TOKEN)));
    await assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), "users/new1"), newUser(TOKEN)));
  });
  it("worker cannot self-approve", async () => {
    await assertFails(updateDoc(doc(as("p1"), "users/p1"), { status: "approved" }));
    await assertSucceeds(updateDoc(doc(as("p1"), "users/p1"), { lastSeen: serverTimestamp() }));
  });
  it("worker cannot set own area in assigned mode", async () => {
    await assertFails(updateDoc(doc(as("w1"), "users/w1"), { areaId: "a2" }));
  });
  it("worker can read only own user doc", async () => {
    await assertSucceeds(getDoc(doc(as("w1"), "users/w1")));
    await assertFails(getDoc(doc(as("w1"), "users/p1")));
  });
  it("admin approves", async () => {
    await assertSucceeds(updateDoc(doc(as("admin"), "users/p1"), { status: "approved", areaId: "a1" }));
  });
});

describe("counts", () => {
  beforeEach(() => seed());
  it("unapproved worker cannot write or read counts", async () => {
    await assertFails(setDoc(doc(as("p1"), "counts/A-1__1"), countData("p1", null)));
    await assertFails(getDoc(doc(as("p1"), "counts/A-1__1")));
  });
  it("approved worker writes in own area with own uid", async () => {
    await assertSucceeds(setDoc(doc(as("w1"), "counts/A-1__1"), countData("w1", "a1")));
  });
  it("rejects wrong area or wrong uid", async () => {
    await assertFails(setDoc(doc(as("w1"), "counts/A-1__1"), countData("w1", "a2")));
    await assertFails(setDoc(doc(as("w1"), "counts/A-1__1"), countData("someone", "a1")));
  });
  it("delete: own record or admin only", async () => {
    await setDoc(doc(as("w1"), "counts/A-1__1"), countData("w1", "a1"));
    await env.withSecurityRulesDisabled(async (ctx) => {
      const adb = ctx.firestore();
      await setDoc(doc(adb, "users/w2"), { name: "x", phone: "3", status: "approved", areaId: "a1", joinToken: TOKEN });
      await setDoc(doc(adb, "counts/A-1__2"), countData("w2", "a1"));
    });
    await assertFails(deleteDoc(doc(as("w1"), "counts/A-1__2")));
    await assertSucceeds(deleteDoc(doc(as("w1"), "counts/A-1__1")));
    await assertSucceeds(deleteDoc(doc(as("admin"), "counts/A-1__2")));
  });
});

describe("config / catalog / areas", () => {
  beforeEach(() => seed());
  it("worker cannot write catalog or config", async () => {
    await assertFails(setDoc(doc(as("w1"), "catalog/0"), { idx: 0, version: 2, products: [] }));
    await assertFails(updateDoc(doc(as("w1"), "config/settings"), { joinToken: "x" }));
    await assertFails(setDoc(doc(as("w1"), "config/admins"), { uids: ["w1"] }));
  });
  it("signed-in can read settings; only approved read catalog", async () => {
    await assertSucceeds(getDoc(doc(as("p1"), "config/settings")));
    await assertFails(getDoc(doc(as("p1"), "catalog/0")));
    await assertSucceeds(getDoc(doc(as("w1"), "catalog/0")));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "config/settings")));
  });
  it("admin can do all", async () => {
    const db = as("admin");
    await assertSucceeds(setDoc(doc(db, "catalog/0"), { idx: 0, version: 2, products: [] }));
    await assertSucceeds(updateDoc(doc(db, "config/settings"), { areaMode: "self" }));
    await assertSucceeds(setDoc(doc(db, "areas/a3"), { name: "C", locationPrefixes: [], assignedUid: "w1" }));
    await assertSucceeds(setDoc(doc(db, "counts/X__1"), countData("admin", "a1")));
    await assertSucceeds(deleteDoc(doc(db, "areas/a3")));
  });
  it("admin can write a count in any area", async () => {
    const db = as("admin");
    await assertSucceeds(setDoc(doc(db, "counts/ADM__1"), countData("admin", "a2")));
    await assertSucceeds(setDoc(doc(db, "counts/ADM__2"), countData("admin", null)));
  });
  it("worker cannot touch areas in assigned mode", async () => {
    await assertFails(updateDoc(doc(as("w1"), "areas/a1"), { assignedUid: "w1" }));
  });
});

describe("self area mode", () => {
  beforeEach(() => seed("self"));
  it("worker claims a free area and releases own", async () => {
    await assertSucceeds(updateDoc(doc(as("w1"), "areas/a1"), { assignedUid: "w1" }));
    await assertSucceeds(updateDoc(doc(as("w1"), "areas/a1"), { assignedUid: null }));
  });
  it("worker cannot take or release someone else's area, or rename", async () => {
    await assertFails(updateDoc(doc(as("w1"), "areas/a2"), { assignedUid: "w1" }));
    await assertFails(updateDoc(doc(as("w1"), "areas/a2"), { assignedUid: null }));
    await assertFails(updateDoc(doc(as("w1"), "areas/a1"), { name: "hack" }));
    await assertFails(updateDoc(doc(as("w1"), "areas/a1"), { assignedUid: "admin" }));
  });
  it("worker sets own areaId; pending cannot", async () => {
    await assertSucceeds(updateDoc(doc(as("w1"), "users/w1"), { areaId: "a1" }));
    await assertFails(updateDoc(doc(as("p1"), "users/p1"), { areaId: "a1" }));
    await assertFails(updateDoc(doc(as("w1"), "users/w1"), { status: "blocked", areaId: "a1" }));
  });
});

describe("unknown barcodes", () => {
  beforeEach(async () => {
    await seed();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, "unknownItems/u1"), unk("w1"));
      await setDoc(doc(db, "unknownItems/u2"), unk("other"));
      await setDoc(doc(db, "barcodeAliases/123"), { sku: "1" });
      await setDoc(doc(db, "extraProducts/X1"), { sku: "X1", barcode: "9", description: "", location: "", extra: {} });
    });
  });
  const unk = (uid: string, status = "open") => ({
    barcode: "123", description: "d", quantity: 2, location: "A-1", areaId: "a1", uid, userName: "w", status,
    createdAt: serverTimestamp(),
  });
  it("approved worker creates own open item; not for others, not non-open, not pending", async () => {
    await assertSucceeds(setDoc(doc(as("w1"), "unknownItems/n1"), unk("w1")));
    await assertFails(setDoc(doc(as("w1"), "unknownItems/n2"), unk("other")));
    await assertFails(setDoc(doc(as("w1"), "unknownItems/n3"), unk("w1", "linked")));
    await assertFails(setDoc(doc(as("p1"), "unknownItems/n4"), unk("p1")));
  });
  it("worker reads only own items; admin reads all", async () => {
    await assertSucceeds(getDoc(doc(as("w1"), "unknownItems/u1")));
    await assertFails(getDoc(doc(as("w1"), "unknownItems/u2")));
    await assertSucceeds(getDoc(doc(as("admin"), "unknownItems/u2")));
  });
  it("only admin updates or deletes items", async () => {
    await assertFails(updateDoc(doc(as("w1"), "unknownItems/u1"), { status: "linked" }));
    await assertFails(deleteDoc(doc(as("w1"), "unknownItems/u1")));
    await assertSucceeds(updateDoc(doc(as("admin"), "unknownItems/u1"), { status: "linked", sku: "1" }));
    await assertSucceeds(deleteDoc(doc(as("admin"), "unknownItems/u2")));
  });
  it("aliases and extra products: approved read, admin write only", async () => {
    for (const path of ["barcodeAliases/123", "extraProducts/X1"]) {
      await assertSucceeds(getDoc(doc(as("w1"), path)));
      await assertFails(getDoc(doc(as("p1"), path)));
      await assertFails(setDoc(doc(as("w1"), path), { sku: "Z" }));
      await assertSucceeds(setDoc(doc(as("admin"), path), { sku: "Z", createdAt: serverTimestamp() }));
    }
  });
});

describe("co-admins", () => {
  beforeEach(async () => {
    await seed();
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "config/admins"), {
        uids: ["admin", "co"], owner: "admin",
        members: { admin: { email: "o@x.com" }, co: { email: "c@x.com" } },
      });
    });
  });
  const ref = (uid: string) => doc(as(uid), "config/admins");

  it("owner adds and removes a co-admin", async () => {
    await assertSucceeds(updateDoc(ref("admin"), { uids: arrayUnion("c2"), "members.c2": { email: "d@x.com" } }));
    await assertSucceeds(updateDoc(ref("admin"), { uids: arrayRemove("c2"), "members.c2": deleteField() }));
  });
  it("co-admin cannot modify config/admins but can read it", async () => {
    await assertSucceeds(getDoc(ref("co")));
    await assertFails(updateDoc(ref("co"), { uids: arrayUnion("evil") }));
    await assertFails(updateDoc(ref("co"), { owner: "co" }));
    await assertFails(updateDoc(ref("co"), { uids: arrayRemove("admin") }));
  });
  it("co-admin has full panel rights otherwise", async () => {
    const db = as("co");
    await assertSucceeds(setDoc(doc(db, "catalog/0"), { idx: 0, version: 2, products: [] }));
    await assertSucceeds(updateDoc(doc(db, "users/p1"), { status: "approved", areaId: "a1" }));
    await assertSucceeds(updateDoc(doc(db, "config/settings"), { areaMode: "self" }));
  });
  it("owner cannot be removed or changed; no delete", async () => {
    await assertFails(updateDoc(ref("admin"), { uids: arrayRemove("admin") }));
    await assertFails(updateDoc(ref("admin"), { owner: "co" }));
    await assertFails(deleteDoc(ref("admin")));
  });
  it("non-admin cannot read or write", async () => {
    await assertFails(getDoc(ref("w1")));
    await assertFails(updateDoc(ref("w1"), { uids: arrayUnion("w1") }));
  });
  it("legacy doc without owner: admin claims ownership for self only", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "config/admins"), { uids: ["admin", "co"] });
    });
    await assertFails(updateDoc(ref("co"), { owner: "admin" }));
    await assertSucceeds(updateDoc(ref("admin"), { owner: "admin" }));
  });
});

describe("resets (owner only, fresh login)", () => {
  beforeEach(async () => {
    await seed();
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "config/admins"), { uids: ["admin", "co"], owner: "admin" });
    });
  });
  const now = () => Math.floor(Date.now() / 1000);
  const as2 = (uid: string, authTime: number) => env.authenticatedContext(uid, { auth_time: authTime }).firestore();
  const log = (uid: string) => ({ by: uid, byEmail: "o@x.com", at: serverTimestamp(), counts: 3, unknownItems: 1 });

  it("owner with fresh auth_time can create a reset log", async () => {
    await assertSucceeds(setDoc(doc(as2("admin", now()), "resets/r1"), log("admin")));
  });
  it("owner with old auth_time cannot", async () => {
    await assertFails(setDoc(doc(as2("admin", now() - 3600), "resets/r1"), log("admin")));
  });
  it("co-admin cannot, even with fresh login", async () => {
    await assertFails(setDoc(doc(as2("co", now()), "resets/r1"), log("co")));
  });
  it("by must be the caller; no update/delete; admins read", async () => {
    await assertFails(setDoc(doc(as2("admin", now()), "resets/r1"), log("co")));
    await assertSucceeds(setDoc(doc(as2("admin", now()), "resets/r2"), log("admin")));
    await assertFails(updateDoc(doc(as2("admin", now()), "resets/r2"), { counts: 0 }));
    await assertFails(deleteDoc(doc(as2("admin", now()), "resets/r2")));
    await assertSucceeds(getDoc(doc(as2("co", now()), "resets/r2")));
    await assertFails(getDoc(doc(as("w1"), "resets/r2")));
  });
});
