import { expect, it, vi } from "vitest";
vi.mock("../src/firebase", () => ({ db: {} }));
import { copiesCsv } from "../src/worker/safetyCopies";

it("the file keeps leading zeros, long barcodes and quotes", () => {
  const csv = copiesCsv([{ path: "counts/x", uid: "u", at: 0, createdAt: null,
    data: { location: "0A-1", sku: "0003", barcode: "7290000000035", description: 'אקריליק 220 מ"ל', quantity: 12, quantityType: "יחידות", userName: "דנה" } }]);
  const row = csv.split("\r\n")[1];
  expect(csv.startsWith("\uFEFF")).toBe(true);
  expect(row).toContain('"=""0003"""');
  expect(row).toContain('"=""7290000000035"""');
  expect(row).toContain('"אקריליק 220 מ""ל","12"');
});
