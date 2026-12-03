import { describe, expect, it } from "vitest";
import { generateTonalScale, hexToCmyk, hexToHsb, hexToRgb } from "../colorMath";

describe("deterministic Brand Bible colour maths", () => {
  it("converts hex to exact 8-bit RGB channels", () => {
    expect(hexToRgb("#D8FF4F")).toEqual({ r: 216, g: 255, b: 79 });
    expect(hexToRgb("d8ff4f")).toEqual({ r: 216, g: 255, b: 79 });
    expect(hexToRgb("#000000")).toEqual({ r: 0, g: 0, b: 0 });
  });

  it("converts hex to print-ready CMYK percentages", () => {
    expect(hexToCmyk("#FFFFFF")).toEqual({ c: 0, m: 0, y: 0, k: 0 });
    expect(hexToCmyk("#000000")).toEqual({ c: 0, m: 0, y: 0, k: 100 });
    expect(hexToCmyk("#FF0000")).toEqual({ c: 0, m: 100, y: 100, k: 0 });
    expect(hexToCmyk("#D8FF4F")).toEqual({ c: 15, m: 0, y: 69, k: 0 });
  });

  it("converts hex to HSB with hue in degrees and percentages", () => {
    expect(hexToHsb("#FF0000")).toEqual({ h: 0, s: 100, b: 100 });
    expect(hexToHsb("#00FF00")).toEqual({ h: 120, s: 100, b: 100 });
    expect(hexToHsb("#0000FF")).toEqual({ h: 240, s: 100, b: 100 });
    expect(hexToHsb("#FFFFFF")).toEqual({ h: 0, s: 0, b: 100 });
    expect(hexToHsb("#000000")).toEqual({ h: 0, s: 0, b: 0 });
    expect(hexToHsb("#808080")).toEqual({ h: 0, s: 0, b: 50 });
    expect(hexToHsb("#D8FF4F")).toEqual({ h: 73, s: 69, b: 100 });
  });

  it("rejects malformed hex values instead of inventing numbers", () => {
    expect(hexToRgb("lime")).toBeNull();
    expect(hexToCmyk("#12345")).toBeNull();
    expect(hexToHsb("not-a-colour")).toBeNull();
    expect(generateTonalScale("lime", 8)).toEqual([]);
  });

  it("generates a deterministic light-to-dark tonal ramp with no duplicates", () => {
    const ramp = generateTonalScale("#2F7A63", 8);
    expect(ramp).toHaveLength(8);
    expect(ramp).toEqual(generateTonalScale("#2F7A63", 8));
    expect(new Set(ramp).size).toBe(8);
    expect(ramp).not.toContain("#2F7A63");
    expect(hexToHsb(ramp[0]!)!.b).toBeGreaterThan(hexToHsb(ramp[7]!)!.b);
    for (const hex of ramp) expect(hex).toMatch(/^#[0-9A-F]{6}$/);
  });

  it("clamps the requested step count to a usable 2-12 range", () => {
    expect(generateTonalScale("#2F7A63", 20)).toHaveLength(12);
    expect(generateTonalScale("#2F7A63", 1)).toHaveLength(2);
  });
});
