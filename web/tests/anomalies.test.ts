import { describe, expect, it } from "vitest";
import { checkSave, longestStreak, shelvesInOrder, streakAlertId, workerAnomalies } from "../src/lib/anomalies";

const ts = (n: number) => ({ toMillis: () => n }) as never;
let clock = 0;
const shelf = (location: string, n: number) => Array.from({ length: n }, (_, i) => ({ location, sku: `${location}-${i}`, createdAt: ts(++clock) }));

describe("too many מקטים on one shelf", () => {
  it("the 10th is fine, the 11th stops the worker", () => {
    expect(checkSave(shelf("A", 9), "A", "x").hold).toBe(false);
    expect(checkSave(shelf("A", 10), "A", "x")).toMatchObject({ hold: true, skus: 11 });
  });
  it("correcting a product already counted is not another מקט, nor is a second barcode of it", () => {
    expect(checkSave(shelf("A", 10), "A", "A-3")).toMatchObject({ hold: false, skus: 10 });
  });
  it("other shelves do not count, and an approved shelf does not stop again", () => {
    expect(checkSave([...shelf("A", 10), ...shelf("B", 3)], "B", "x").hold).toBe(false);
    expect(checkSave(shelf("A", 11), "A", "x", ["A"]).hold).toBe(false);
    expect(checkSave(shelf("A", 11), "A", "x", ["B"]).hold).toBe(true);
  });
});

describe("loaded shelves in a row", () => {
  const three = () => [...shelf("A", 8), ...shelf("B", 8), ...shelf("C", 8)];
  it("the 4th in a row alerts, once, when it gets its 8th מקט", () => {
    expect(checkSave([...three(), ...shelf("D", 6)], "D", "x").streak).toBeNull();
    expect(checkSave([...three(), ...shelf("D", 7)], "D", "x").streak?.map((s) => s.location)).toEqual(["D", "C", "B", "A"]);
    expect(checkSave([...three(), ...shelf("D", 8)], "D", "x").streak).toBeNull();
  });
  it("three in a row do not alert, and a normal shelf in between breaks the run", () => {
    expect(checkSave([...shelf("A", 8), ...shelf("B", 8), ...shelf("C", 7)], "C", "x").streak).toBeNull();
    expect(checkSave([...shelf("A", 8), ...shelf("B", 8), ...shelf("N", 7), ...shelf("C", 8), ...shelf("D", 7)], "D", "x").streak).toBeNull();
  });
  it("one alert id for shelves 4-7 of a run, another from the 8th", () => {
    const run = (n: number) => Array.from({ length: n }, (_, i) => ({ location: `S/${n - i}`, skus: 8, last: 0 }));
    expect(streakAlertId("u", run(4), "d")).toBe(streakAlertId("u", run(7), "d"));
    expect(streakAlertId("u", run(8), "d")).not.toBe(streakAlertId("u", run(7), "d"));
    expect(streakAlertId("u", run(4), "d")).not.toContain("/");
  });
});

it("per worker figures", () => {
  const rows = [...shelf("A", 11), ...shelf("B", 8), ...shelf("C", 2)].map((r) => ({ ...r, uid: "u", userName: "אבי" }));
  expect(workerAnomalies([...shelf("Z", 1).map((r) => ({ ...r, uid: "v", userName: "בני" })), ...rows])[0])
    .toMatchObject({ uid: "u", loaded: 2, over: 1, longest: 2, average: 7 });
  expect(longestStreak(shelvesInOrder(rows))).toBe(2);
});
