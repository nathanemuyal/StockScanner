import { describe, expect, it } from "vitest";
import { nameNoteFields } from "../src/lib/counts";

describe("suggested product name on a count", () => {
  it("no suggestion stores no fields", () => expect(nameNoteFields("  ", "דני")).toEqual({}));
  it("an unchanged suggestion keeps its author, a new one gets the current worker", () => {
    const kept = { nameNote: "א", nameNoteBy: "רות" };
    expect(nameNoteFields("א", "דני", kept)).toEqual(kept);
    expect(nameNoteFields(" ב ", "דני", kept)).toEqual({ nameNote: "ב", nameNoteBy: "דני" });
  });
});
