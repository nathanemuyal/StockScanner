import { describe, expect, it } from "vitest";
import { countId, createConsensus, normalizePhone, parseQty } from "../src/worker/logic";

describe("normalizePhone", () => {
  it("accepts valid formats", () => {
    expect(normalizePhone("050-1234567")).toBe("0501234567");
    expect(normalizePhone("052 123 4567")).toBe("0521234567");
    expect(normalizePhone("+972501234567")).toBe("0501234567");
    expect(normalizePhone("972541234567")).toBe("0541234567");
  });
  it("rejects invalid", () => {
    for (const s of ["", "03-1234567", "050123456", "05012345678", "abc", "060-1234567"])
      expect(normalizePhone(s)).toBeNull();
  });
});

describe("countId", () => {
  it("joins location and sku, keeps leading zeros", () => {
    expect(countId("A-01", "00123", "729")).toBe("A-01__00123__729");
  });
  it("never contains a slash", () => {
    expect(countId("A/1", "x", "b")).not.toContain("/");
  });
});

describe("consensus", () => {
  it("needs two consecutive equal frames", () => {
    const c = createConsensus(2);
    expect(c.push("A")).toBeNull();
    expect(c.push("A")).toBe("A");
  });
  it("resets on different value or no detection", () => {
    const c = createConsensus(2);
    expect(c.push("A")).toBeNull();
    expect(c.push("B")).toBeNull();
    expect(c.push(null)).toBeNull();
    expect(c.push("B")).toBeNull();
    expect(c.push("B")).toBe("B");
  });
});

describe("parseQty", () => {
  it("parses non-negative ints", () => {
    expect(parseQty(" 12 ")).toBe(12);
    expect(parseQty("0")).toBe(0);
    expect(parseQty("")).toBeNull();
    expect(parseQty("-1")).toBeNull();
    expect(parseQty("1.5")).toBeNull();
  });
});

describe("joinTokenFromQr", () => {
  it("reads the token of a join link and rejects anything else", async () => {
    const { joinTokenFromQr } = await import("../src/worker/logic");
    expect(joinTokenFromQr("https://stock-scanner-64479.web.app/join?t=abc123")).toBe("abc123");
    expect(joinTokenFromQr("  https://x.example/join?t=a%20b ")).toBe("a b");
    expect(joinTokenFromQr("https://x.example/join")).toBeNull();
    expect(joinTokenFromQr("A-01-02")).toBeNull();
  });
});
