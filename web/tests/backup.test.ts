import { expect, it, vi } from "vitest";
import { Timestamp } from "firebase/firestore";
vi.mock("../src/firebase", () => ({ db: {}, auth: {} }));
import { pack, parseBackup, unpack } from "../src/lib/backup";

it("a document survives the file unchanged, times included", () => {
  const d = { sku: "0003", quantity: 12, areaId: null, updatedAt: new Timestamp(1798650000, 123000000), extra: { a: ["1", { t: new Timestamp(5, 6) }] } };
  const back = unpack(JSON.parse(JSON.stringify(pack(d)))) as typeof d;
  expect(back).toEqual(d);
  expect(back.updatedAt).toBeInstanceOf(Timestamp);
});

it("only a backup file is accepted", () => {
  for (const t of ["", "not json", "null", "[]", '{"a":1}']) expect(() => parseBackup(t)).toThrow("זה לא קובץ גיבוי");
  expect(() => parseBackup('{"format":"stockscanner-backup","version":2,"collections":{}}')).toThrow("גרסה חדשה יותר");
  expect(parseBackup('{"format":"stockscanner-backup","version":1,"collections":{}}').version).toBe(1);
});
