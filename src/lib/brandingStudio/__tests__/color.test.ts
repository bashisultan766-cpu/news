import { describe, expect, it } from "vitest";
import { colorValues, contrastRatio, hexToRgb, rgbToCmyk, wcagNote } from "../color";

describe("Brand Bible colour maths", () => {
  it("converts hex to RGB and print-ready CMYK", () => {
    expect(hexToRgb("#D8FF4F")).toEqual({ r: 216, g: 255, b: 79 });
    expect(rgbToCmyk({ r: 255, g: 255, b: 255 })).toEqual({ c: 0, m: 0, y: 0, k: 0 });
    expect(rgbToCmyk({ r: 0, g: 0, b: 0 })).toEqual({ c: 0, m: 0, y: 0, k: 100 });
    expect(colorValues("#D8FF4F")?.cmyk).toEqual({ c: 15, m: 0, y: 69, k: 0 });
  });

  it("returns null for invalid hex values", () => {
    expect(hexToRgb("lime")).toBeNull();
    expect(colorValues("#12345")).toBeNull();
  });

  it("reports honest WCAG contrast", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 0);
    expect(wcagNote("#000000", "#FFFFFF")).toContain("AAA");
    expect(wcagNote("#AAAAAA", "#FFFFFF")).toContain("fails AA");
  });
});
