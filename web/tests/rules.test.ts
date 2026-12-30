import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import {
  assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { arrayRemove, arrayUnion, deleteDoc, deleteField, doc, getDoc, setDoc, serverTimestamp, updateDoc, writeBatch } from "firebase/firestore";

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
    await setDoc(doc(db, "config/join"), { token: TOKEN });
    await setDoc(doc(db, "config/settings"), { areaMode, catalogVersion: 1, catalogChunks: 1 });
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
    }
    await assertSucceeds(setDoc(doc(as("admin"), "barcodeAliases/123"), { sku: "Z", createdAt: serverTimestamp() }));
  });
  const manual = (sku: string, by = "admin", more: Record<string, unknown> = {}) => ({
    sku, barcode: "1", description: "מוצר", location: "", extra: {}, manual: true, createdBy: by, createdAt: serverTimestamp(), ...more,
  });
  it("owner adds a manual מקט; a worker cannot", async () => {
    await assertSucceeds(setDoc(doc(as("admin"), "extraProducts/NEW"), manual("NEW", "admin", { barcodes: [{ barcode: "2", role: "בודד", content: 0, seq: 0 }] })));
    await assertFails(setDoc(doc(as("w1"), "extraProducts/W"), manual("W", "w1")));
    await assertFails(setDoc(doc(as("p1"), "extraProducts/W"), manual("W", "p1")));
  });
  it("manual מקט must be marked manual, match its id, be by the writer and carry only known fields", async () => {
    await assertFails(setDoc(doc(as("admin"), "extraProducts/N1"), { sku: "N1", barcode: "1", description: "", location: "", extra: {} }));
    await assertFails(setDoc(doc(as("admin"), "extraProducts/N2"), manual("OTHER")));
    await assertFails(setDoc(doc(as("admin"), "extraProducts/N3"), manual("N3", "w1")));
    await assertFails(setDoc(doc(as("admin"), "extraProducts/N4"), manual("N4", "admin", { evil: 1 })));
  });
  it("an existing מקט is never overwritten; legacy docs stay immutable", async () => {
    await assertFails(setDoc(doc(as("admin"), "extraProducts/X1"), manual("X1")));
    await assertFails(deleteDoc(doc(as("admin"), "extraProducts/X1")));
    await assertSucceeds(setDoc(doc(as("admin"), "extraProducts/M1"), manual("M1")));
    await assertFails(setDoc(doc(as("admin"), "extraProducts/M1"), manual("M1", "admin", { description: "x" })));
    await assertFails(deleteDoc(doc(as("w1"), "extraProducts/M1")));
    await assertSucceeds(deleteDoc(doc(as("admin"), "extraProducts/M1")));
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
  it("co-admin cannot import the catalog; the owner can", async () => {
    await assertFails(setDoc(doc(as("co"), "catalog/0"), { idx: 0, version: 2, products: [] }));
    await assertFails(deleteDoc(doc(as("co"), "catalog/0")));
    await assertSucceeds(setDoc(doc(as("admin"), "catalog/0"), { idx: 0, version: 2, products: [] }));
    const m = (by: string) => ({ sku: "C9", barcode: "", description: "", location: "", extra: {}, manual: true, createdBy: by });
    await assertFails(setDoc(doc(as("co"), "extraProducts/C9"), m("co")));
    await assertSucceeds(setDoc(doc(as("admin"), "extraProducts/C9"), m("admin")));
  });
  it("co-admin has full panel rights otherwise", async () => {
    const db = as("co");
    await assertSucceeds(updateDoc(doc(db, "users/p1"), { status: "approved", areaId: "a1" }));
    await assertSucceeds(updateDoc(doc(db, "config/settings"), { areaMode: "self" }));
  });
  it("a block by the owner is lifted, or the user deleted, only by the owner", async () => {
    const u = (by: string) => doc(as(by), "users/w1");
    await assertSucceeds(updateDoc(u("admin"), { status: "blocked", blockedBy: "admin" }));
    await assertFails(updateDoc(u("co"), { status: "approved", blockedBy: deleteField() }));
    await assertFails(updateDoc(u("co"), { status: "approved" }));
    await assertFails(updateDoc(u("co"), { blockedBy: "co" }));
    await assertFails(deleteDoc(u("co")));
    await assertSucceeds(updateDoc(u("co"), { status: "blocked", areaId: null, allowedShelves: arrayUnion("A-1") })); // deciding on a held shelf
    await assertFails(updateDoc(u("w1"), { status: "approved" }));
    await assertFails(updateDoc(u("w1"), { blockedBy: "w1" }));
    await assertSucceeds(updateDoc(u("admin"), { status: "approved", blockedBy: deleteField() }));
    // a co-admin's own block: any admin; it cannot be signed with the owner's name
    await assertFails(updateDoc(u("co"), { status: "blocked", blockedBy: "admin" }));
    await assertSucceeds(updateDoc(u("co"), { status: "blocked", blockedBy: "co" }));
    await assertSucceeds(updateDoc(u("co"), { status: "approved", blockedBy: deleteField() }));
    // blocked before blockedBy existed
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), "users/w1"), { status: "blocked" }));
    await assertSucceeds(updateDoc(u("co"), { status: "approved", blockedBy: deleteField() }));
    await assertSucceeds(deleteDoc(u("co")));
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

describe("additional hardening", () => {
  beforeEach(async () => {
    await seed();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, "users/w2"), { name: "w2", phone: "3", status: "approved", areaId: "a2", joinToken: TOKEN });
      await setDoc(doc(db, "users/b1"), { name: "b", phone: "4", status: "blocked", areaId: "a1", joinToken: TOKEN });
      await setDoc(doc(db, "counts/A-1__1__1"), { ...countData("w1", "a1"), updatedAt: new Date() });
    });
  });

  it("blocked worker cannot read or write counts, catalog or unknown items", async () => {
    await assertFails(getDoc(doc(as("b1"), "counts/A-1__1__1")));
    await assertFails(setDoc(doc(as("b1"), "counts/A-1__9__9"), countData("b1", "a1")));
    await assertFails(getDoc(doc(as("b1"), "catalog/0")));
    await assertFails(setDoc(doc(as("b1"), "unknownItems/x"), { barcode: "1", uid: "b1", status: "open" }));
  });

  it("worker in another area cannot write into this area's counts, nor delete another worker's line", async () => {
    await assertFails(setDoc(doc(as("w2"), "counts/A-1__2__2"), countData("w2", "a1")));
    await assertFails(deleteDoc(doc(as("w2"), "counts/A-1__1__1")));
    await assertSucceeds(setDoc(doc(as("w2"), "counts/B-1__2__2"), countData("w2", "a2")));
  });

  it("worker cannot write a count claiming another worker's uid", async () => {
    await assertFails(setDoc(doc(as("w2"), "counts/B-1__3__3"), countData("w1", "a2")));
    await assertFails(updateDoc(doc(as("w1"), "counts/A-1__1__1"), { uid: "w2" }));
  });

  it("same-area worker may overwrite a shared row (last write wins) but only as themselves", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "users/w3"), { name: "w3", phone: "5", status: "approved", areaId: "a1", joinToken: TOKEN });
    });
    await assertSucceeds(setDoc(doc(as("w3"), "counts/A-1__1__1"), countData("w3", "a1")));
    await assertFails(setDoc(doc(as("w3"), "counts/A-1__1__1"), countData("w1", "a1")));
  });

  it("worker cannot write or read config/admins, nor delete users, areas or settings", async () => {
    await assertFails(getDoc(doc(as("w1"), "config/admins")));
    await assertFails(updateDoc(doc(as("w1"), "config/admins"), { uids: ["w1", "admin"], owner: "w1" }));
    await assertFails(deleteDoc(doc(as("w1"), "users/w1")));
    await assertFails(deleteDoc(doc(as("w1"), "areas/a1")));
    await assertFails(updateDoc(doc(as("w1"), "config/settings"), { joinToken: "hacked" }));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "config/settings")));
  });

  it("worker cannot change own status/phone/name/joinToken, only lastSeen", async () => {
    for (const patch of [{ status: "pending" }, { name: "x" }, { phone: "9" }, { joinToken: "z" }, { areaId: "a2" }])
      await assertFails(updateDoc(doc(as("w1"), "users/w1"), patch));
    await assertSucceeds(updateDoc(doc(as("w1"), "users/w1"), { lastSeen: serverTimestamp() }));
  });

  it("admin can approve, assign area, delete users and clear counts", async () => {
    await assertSucceeds(updateDoc(doc(as("admin"), "users/p1"), { status: "approved", areaId: "a1" }));
    await assertSucceeds(deleteDoc(doc(as("admin"), "counts/A-1__1__1")));
    await assertSucceeds(deleteDoc(doc(as("admin"), "users/b1")));
  });
});

// `resets` audit log lives on feature/cloud-web-reset-count; these only run once the rules have it.
const hasResets = readFileSync("firestore.rules", "utf8").includes("match /resets/");
describe.skipIf(!hasResets)("resets audit log", () => {
  beforeEach(async () => {
    await seed();
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "config/admins"), { uids: ["admin", "co"], owner: "admin" });
    });
  });
  const fresh = (uid: string) => env.authenticatedContext(uid, { auth_time: Math.floor(Date.now() / 1000) }).firestore();
  const stale = (uid: string) => env.authenticatedContext(uid, { auth_time: Math.floor(Date.now() / 1000) - 3600 }).firestore();
  const entry = (by: string) => ({ by, at: serverTimestamp(), counts: 3 });

  it("owner with a recent login can create; stale login, co-admin and workers cannot", async () => {
    await assertSucceeds(setDoc(doc(fresh("admin"), "resets/r1"), entry("admin")));
    await assertFails(setDoc(doc(stale("admin"), "resets/r2"), entry("admin")));
    await assertFails(setDoc(doc(fresh("co"), "resets/r3"), entry("co")));
    await assertFails(setDoc(doc(fresh("w1"), "resets/r4"), entry("w1")));
    await assertFails(setDoc(doc(fresh("admin"), "resets/r5"), entry("co")));
  });
  it("log is immutable and readable by admins only", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), "resets/r1"), { by: "admin" }); });
    await assertFails(updateDoc(doc(fresh("admin"), "resets/r1"), { by: "x" }));
    await assertFails(deleteDoc(doc(fresh("admin"), "resets/r1")));
    await assertSucceeds(getDoc(doc(as("co"), "resets/r1")));
    await assertFails(getDoc(doc(as("w1"), "resets/r1")));
  });
});

describe("security hardening", () => {
  beforeEach(() => seed());
  it("join token is not readable by workers or anonymous users, only admins", async () => {
    await assertFails(getDoc(doc(as("w1"), "config/join")));
    await assertFails(getDoc(doc(as("anon"), "config/join")));
    await assertSucceeds(getDoc(doc(as("admin"), "config/join")));
    await assertFails(setDoc(doc(as("w1"), "config/join"), { token: "x" }));
  });
  it("legacy settings.joinToken still works until migrated", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await deleteDoc(doc(db, "config/join"));
      await setDoc(doc(db, "config/settings"), { joinToken: TOKEN, areaMode: "assigned" });
    });
    const u = { name: "n", phone: "1", status: "pending", areaId: null, joinToken: TOKEN, createdAt: serverTimestamp() };
    await assertSucceeds(setDoc(doc(as("new1"), "users/new1"), u));
    await assertFails(setDoc(doc(as("new2"), "users/new2"), { ...u, joinToken: "bad" }));
  });
  it("no token configured at all: nobody can join", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await deleteDoc(doc(db, "config/join"));
      await setDoc(doc(db, "config/settings"), { areaMode: "assigned" });
    });
    await assertFails(setDoc(doc(as("new1"), "users/new1"),
      { name: "n", phone: "1", status: "pending", areaId: null, joinToken: "", createdAt: serverTimestamp() }));
  });
  it("join document rejects extra fields and oversized values", async () => {
    const u = { name: "n", phone: "1", status: "pending", areaId: null, joinToken: TOKEN, createdAt: serverTimestamp() };
    await assertFails(setDoc(doc(as("new1"), "users/new1"), { ...u, isAdmin: true }));
    await assertFails(setDoc(doc(as("new2"), "users/new2"), { ...u, name: "x".repeat(101) }));
    await assertFails(setDoc(doc(as("new3"), "users/new3"), { ...u, name: "" }));
  });
  it("worker count must have valid types, ranges and no extra fields", async () => {
    const ok = countData("w1", "a1");
    await assertFails(setDoc(doc(as("w1"), "counts/V__1"), { ...ok, quantity: -1 }));
    await assertFails(setDoc(doc(as("w1"), "counts/V__2"), { ...ok, quantity: "5" }));
    await assertFails(setDoc(doc(as("w1"), "counts/V__3"), { ...ok, quantity: 1e12 }));
    await assertFails(setDoc(doc(as("w1"), "counts/V__4"), { ...ok, quantityType: "other" }));
    await assertFails(setDoc(doc(as("w1"), "counts/V__5"), { ...ok, description: "x".repeat(301) }));
    await assertFails(setDoc(doc(as("w1"), "counts/V__6"), { ...ok, extra: "x" }));
    await assertSucceeds(setDoc(doc(as("w1"), "counts/V__7"), ok));
    await assertSucceeds(setDoc(doc(as("w1"), "counts/V__8"), { ...ok, nameNote: "שם אחר", nameNoteBy: "w" }));
    await assertFails(setDoc(doc(as("w1"), "counts/V__9"), { ...ok, nameNote: "x".repeat(201) }));
    await assertFails(setDoc(doc(as("w1"), "counts/V__10"), { ...ok, nameNote: 5 }));
  });
  it("worker unknown item must be well-formed", async () => {
    const ok = { barcode: "123", description: "d", quantity: 2, location: "A-1", areaId: "a1", uid: "w1", userName: "w", status: "open", createdAt: serverTimestamp() };
    await assertFails(setDoc(doc(as("w1"), "unknownItems/u1"), { ...ok, quantity: 0 }));
    await assertFails(setDoc(doc(as("w1"), "unknownItems/u2"), { ...ok, barcode: "9".repeat(501) }));
    await assertFails(setDoc(doc(as("w1"), "unknownItems/u3"), { ...ok, note: "x" }));
    await assertSucceeds(setDoc(doc(as("w1"), "unknownItems/u4"), ok));
    const mixed = { ...ok, quantity: 27, quantityType: "מעורב", packageContent: 6, packageCount: 4, looseUnits: 3 };
    await assertSucceeds(setDoc(doc(as("w1"), "unknownItems/u5"), mixed));
    await assertFails(setDoc(doc(as("w1"), "unknownItems/u6"), { ...mixed, quantityType: "x" }));
    await assertFails(setDoc(doc(as("w1"), "unknownItems/u7"), { ...mixed, packageCount: -1 }));
  });
  it("worker may send a photo instead of a barcode, but only a small JPEG", async () => {
    const photo = "data:image/jpeg;base64," + "A".repeat(1000);
    const ok = { barcode: "", photo, description: "d", quantity: 2, location: "A-1", areaId: "a1", uid: "w1", userName: "w", status: "open", createdAt: serverTimestamp() };
    await assertSucceeds(setDoc(doc(as("w1"), "unknownItems/p1"), ok));
    await assertFails(setDoc(doc(as("w1"), "unknownItems/p2"), (({ photo: _p, ...noPhoto }) => noPhoto)(ok))); // no barcode and no photo: nothing to identify the product
    await assertFails(setDoc(doc(as("w1"), "unknownItems/p3"), { ...ok, photo: "data:image/jpeg;base64," + "A".repeat(200_000) }));
    await assertFails(setDoc(doc(as("w1"), "unknownItems/p4"), { ...ok, photo: "http://evil.example/x.jpg" }));
  });
});

describe("shelf locks", () => {
  beforeEach(async () => {
    await seed();
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "users/w2"), { name: "x", phone: "3", status: "approved", areaId: null, joinToken: TOKEN });
    });
  });
  const lock = (uid: string) => ({ location: "A-1", uid, userName: uid, at: serverTimestamp() });
  const heldBy = (uid: string, minutesAgo: number) => env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "shelfLocks/A-1"), { ...lock(uid), at: new Date(Date.now() - minutesAgo * 60_000) });
  });
  it("a free shelf is taken by its holder only, and others cannot take or release it", async () => {
    await assertFails(setDoc(doc(as("w1"), "shelfLocks/A-1"), lock("w2")));
    await assertFails(setDoc(doc(as("p1"), "shelfLocks/A-1"), lock("p1")));
    await assertFails(setDoc(doc(as("w1"), "shelfLocks/A-1"), { ...lock("w1"), at: new Date(Date.now() + 9e6) }));
    await assertSucceeds(setDoc(doc(as("w1"), "shelfLocks/A-1"), lock("w1")));
    await assertFails(setDoc(doc(as("w2"), "shelfLocks/A-1"), lock("w2")));
    await assertFails(deleteDoc(doc(as("w2"), "shelfLocks/A-1")));
    await assertSucceeds(updateDoc(doc(as("w1"), "shelfLocks/A-1"), { at: serverTimestamp() }));
    await assertSucceeds(deleteDoc(doc(as("w1"), "shelfLocks/A-1")));
  });
  it("a lock left for 30 minutes can be taken over; an admin can always release", async () => {
    await heldBy("w1", 29);
    await assertFails(setDoc(doc(as("w2"), "shelfLocks/A-1"), lock("w2")));
    await heldBy("w1", 31);
    await assertSucceeds(setDoc(doc(as("w2"), "shelfLocks/A-1"), lock("w2")));
    await assertSucceeds(deleteDoc(doc(as("admin"), "shelfLocks/A-1")));
  });
});

describe("alerts and holds", () => {
  beforeEach(() => seed());
  const alert = (uid: string, extra = {}) => ({
    type: "shelf", uid, userName: uid, location: "A-1", skus: 11, status: "open", createdAt: serverTimestamp(), ...extra });
  const holdMyself = (uid: string, target = uid, id = "x1") => {
    const db = as(uid), b = writeBatch(db);
    b.set(doc(db, "alerts", id), alert(uid));
    b.update(doc(db, "users", target), { hold: { alertId: id, location: "A-1", at: serverTimestamp() } });
    return b.commit();
  };
  it("a worker stops only themselves, together with the alert", async () => {
    await assertFails(updateDoc(doc(as("w1"), "users/w1"), { hold: { alertId: "none", location: "A-1", at: serverTimestamp() } }));
    await assertFails(holdMyself("w1", "p1"));
    await assertFails(holdMyself("p1"));
    await assertSucceeds(holdMyself("w1"));
  });
  it("while held: no counts, no deletes, no unknown items, and no way out but the admin", async () => {
    await assertSucceeds(setDoc(doc(as("w1"), "counts/c1"), countData("w1", "a1")));
    await holdMyself("w1");
    await assertFails(setDoc(doc(as("w1"), "counts/c2"), countData("w1", "a1")));
    await assertFails(deleteDoc(doc(as("w1"), "counts/c1")));
    await assertFails(setDoc(doc(as("w1"), "unknownItems/u1"), { barcode: "9", description: "", quantity: 1, location: "A-1", areaId: "a1",
      uid: "w1", userName: "w", status: "open", createdAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(as("w1"), "users/w1"), { hold: deleteField() }));
    await assertFails(updateDoc(doc(as("w1"), "users/w1"), { hold: null }));
    await assertSucceeds(updateDoc(doc(as("w1"), "users/w1"), { lastSeen: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(as("admin"), "users/w1"), { hold: deleteField(), allowedShelves: ["A-1"] }));
    await assertSucceeds(setDoc(doc(as("w1"), "counts/c2"), countData("w1", "a1")));
  });
  it("a worker cannot approve shelves for themselves, or read or change alerts", async () => {
    await assertFails(updateDoc(doc(as("w1"), "users/w1"), { allowedShelves: ["A-1"] }));
    await assertFails(setDoc(doc(as("w1"), "alerts/x2"), alert("other")));
    await assertFails(setDoc(doc(as("w1"), "alerts/x2"), alert("w1", { status: "done" })));
    await assertSucceeds(setDoc(doc(as("w1"), "alerts/x2"), alert("w1")));
    await assertFails(getDoc(doc(as("w1"), "alerts/x2")));
    await assertFails(setDoc(doc(as("w1"), "alerts/x2"), alert("w1", { type: "streak" })));
    await assertFails(deleteDoc(doc(as("w1"), "alerts/x2")));
  });
  it("an admin decides once", async () => {
    await setDoc(doc(as("w1"), "alerts/x3"), alert("w1"));
    await assertSucceeds(updateDoc(doc(as("admin"), "alerts/x3"), { status: "done" }));
    await assertFails(updateDoc(doc(as("admin"), "alerts/x3"), { countAction: "delete" }));
  });
});
