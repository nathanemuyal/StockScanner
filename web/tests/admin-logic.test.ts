import { describe, expect, it } from "vitest";
import { computeStats, exportFileName, generateJoinToken, lastCounts, parsePrefixes, searchCounts, sortUsers } from "../src/admin/logic";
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
  it("exportFileName", () => expect(exportFileName(new Date(2026, 0, 5))).toBe("ספירה_2026-01-05.xlsx"));
  it("sortUsers: pending first", () => {
    const u = (name: string, status: UserDoc["status"]) => ({ uid: name, name, status }) as UserDoc;
    expect(sortUsers([u("ב", "approved"), u("ג", "blocked"), u("א", "pending")]).map((x) => x.status)).toEqual(["pending", "approved", "blocked"]);
  });
});

describe("stats", () => {
  const counts = [c({ quantity: 5 }), c({ quantity: 3, uid: "u2", userName: "רון", areaId: "a2" }), c({ quantity: 2, areaId: null })];
  it("groups by area and worker", () => {
    const s = computeStats(counts, [{ id: "a1", name: "מחסן" }]);
    expect(s.total).toBe(10);
    expect(s.lines).toBe(3);
    expect(s.byWorker.find((w) => w.key === "u1")).toMatchObject({ lines: 2, units: 7 });
    expect(s.byArea.map((a) => a.label).sort()).toEqual(["אזור שנמחק", "מחסן", "ללא אזור"].sort());
  });
  it("lastCounts and search", () => {
    const r = [c({ sku: "x", updatedAt: ts(1) }), c({ sku: "y", updatedAt: ts(9) })];
    expect(lastCounts(r, 1)[0].sku).toBe("y");
    expect(searchCounts(r, "Y")).toHaveLength(1);
    expect(searchCounts(r, "")).toHaveLength(2);
  });
});
