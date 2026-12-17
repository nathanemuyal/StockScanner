import { describe, expect, it } from "vitest";
import { computeStats, generateJoinToken, lastCounts, parsePrefixes, searchCounts, sortUsers, uncountedProducts, workerCountsFilter } from "../src/admin/logic";
import type { CountDoc, UserDoc } from "../src/types";

const ts = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) }) as never;
const c = (o: Partial<CountDoc>): CountDoc => ({
  sku: "1", barcode: "b", description: "d", location: "A-1", areaId: "a1", uid: "u1", userName: "דני",
  quantityType: "יחידות", packageContent: 0, packageCount: 0, looseUnits: 0, quantity: 1, ...o,
});

describe("generateJoinToken", () => {
  it("is 24 URL-safe chars and differs between calls", () => {
    const a = generateJoinToken(), b = generateJoinToken();
    expect(a).toMatch(/^[A-Za-z0-9]{24}$/);
    expect(a).not.toBe(b);
  });
  it("skips biased bytes", () => {
    const t = generateJoinToken(4, (arr) => arr.fill(255).fill(1, 0, 2).fill(2, 2, 4));
    expect(t.length).toBe(4);
  });
});

describe("helpers", () => {
  it("parsePrefixes", () => expect(parsePrefixes(" A-, B- ,,C")).toEqual(["A-", "B-", "C"]));
  it("sortUsers: pending first", () => {
    const u = (name: string, status: UserDoc["status"]) => ({ uid: name, name, status }) as UserDoc;
    expect(sortUsers([u("ב", "approved"), u("ג", "blocked"), u("א", "pending")]).map((x) => x.status)).toEqual(["pending", "approved", "blocked"]);
  });
});

describe("stats", () => {
  const counts = [c({ quantity: 5 }), c({ quantity: 3, uid: "u2", userName: "רון", areaId: "a2" }), c({ quantity: 2, areaId: null })];
  it("groups by area and worker", () => {
    const s = computeStats(counts, [{ id: "a1", name: "מחסן" }]);
    expect(s.lines).toBe(3);
    expect(s.skus).toBe(1);
    expect(s.byWorker.find((w) => w.key === "u1")).toMatchObject({ lines: 2, skus: 1 });
    expect(s.byArea.map((a) => a.label).sort()).toEqual(["אזור שנמחק", "מחסן", "ללא אזור"].sort());
  });
  it("counts distinct SKUs once per total, area and worker", () => {
    const r = [
      c({ sku: "1", location: "A-1" }), c({ sku: "1", location: "A-2" }), c({ sku: "1", barcode: "b2" }),
      c({ sku: "2" }), c({ sku: "1", uid: "u2", userName: "רון", areaId: "a2" }),
    ];
    const s = computeStats(r, [{ id: "a1", name: "מחסן" }]);
    expect(s.skus).toBe(2);
    expect(s.byArea.find((a) => a.key === "a1")).toMatchObject({ lines: 4, skus: 2 });
    expect(s.byArea.find((a) => a.key === "a2")).toMatchObject({ lines: 1, skus: 1 });
    expect(s.byWorker.find((w) => w.key === "u1")).toMatchObject({ lines: 4, skus: 2 });
    expect(s.byWorker.find((w) => w.key === "u2")).toMatchObject({ lines: 1, skus: 1 });
  });
  it("lists uncounted SKUs", () => {
    const left = uncountedProducts([{ sku: "1" }, { sku: "2" }, { sku: "2" }, { sku: "3" }], [c({ sku: "1" })]);
    expect(left.map((p) => p.sku)).toEqual(["2", "3"]);
  });
  it("lastCounts and search", () => {
    const r = [c({ sku: "x", updatedAt: ts(1) }), c({ sku: "y", updatedAt: ts(9) })];
    expect(lastCounts(r, 1)[0].sku).toBe("y");
    expect(searchCounts(r, "Y")).toHaveLength(1);
    expect(searchCounts(r, "")).toHaveLength(2);
  });
});

describe("workerCountsFilter", () => {
  const rows = [c({ uid: "u1", location: "A-1", sku: "100", description: "נייר" }), c({ uid: "u1", location: "B-2", sku: "200", barcode: "729", description: "כוס" }),
    c({ uid: "u2", location: "A-1", sku: "100", description: "נייר" })];
  it("keeps only that worker, then narrows by shelf and product", () => {
    expect(workerCountsFilter(rows, "u1", "", "")).toHaveLength(2);
    expect(workerCountsFilter(rows, "u1", "A-1", "")).toHaveLength(1);
    expect(workerCountsFilter(rows, "u1", "", "כוס")).toHaveLength(1);
    expect(workerCountsFilter(rows, "u1", "", "729")).toHaveLength(1);
    expect(workerCountsFilter(rows, "u1", "B-2", "נייר")).toHaveLength(0);
    expect(workerCountsFilter(rows, "u2", "", "").every((r) => r.uid === "u2")).toBe(true);
  });
});
