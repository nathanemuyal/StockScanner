import { describe, expect, it } from "vitest";
import { fitSize } from "../src/lib/photo";

describe("fitSize", () => {
  it("shrinks the longer side to the limit, keeping the ratio", () => {
    expect(fitSize(4000, 3000, 800)).toEqual({ width: 800, height: 600 });
    expect(fitSize(3000, 4000, 800)).toEqual({ width: 600, height: 800 });
  });
  it("never enlarges a small picture", () => {
    expect(fitSize(300, 200, 800)).toEqual({ width: 300, height: 200 });
  });
});
