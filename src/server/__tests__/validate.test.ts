import { describe, expect, it } from "vitest";
import { intIn } from "../validate";

describe("intIn", () => {
  it("uses the fallback for absent search parameters", () => {
    expect(intIn(null, 1, 50, 20)).toBe(20);
    expect(intIn(undefined, 1, 50, 20)).toBe(20);
    expect(intIn("", 1, 50, 20)).toBe(20);
  });

  it("clamps explicit numeric values", () => {
    expect(intIn("5", 1, 50, 20)).toBe(5);
    expect(intIn("0", 1, 50, 20)).toBe(1);
    expect(intIn("999", 1, 50, 20)).toBe(50);
  });
});
