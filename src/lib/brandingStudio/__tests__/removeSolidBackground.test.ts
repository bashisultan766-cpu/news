import { describe, expect, it } from "vitest";
import { applySolidBackgroundCutout, detectCornerColor } from "../removeSolidBackground";

function image(width: number, height: number, paint: (x: number, y: number) => [number, number, number, number]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const [r, g, b, a] = paint(x, y);
      data[index] = r;
      data[index + 1] = g;
      data[index + 2] = b;
      data[index + 3] = a;
    }
  }
  return data;
}

describe("solid background cutout", () => {
  it("detects the corner colour and clears only background alpha", () => {
    const data = image(5, 5, (x, y) =>
      x === 2 && y === 2 ? [220, 40, 40, 255] : [245, 245, 242, 255],
    );
    expect(detectCornerColor(data, 5, 5)).toEqual({ r: 245, g: 245, b: 242 });

    const cut = applySolidBackgroundCutout(data, 5, 5);
    const alphaAt = (x: number, y: number) => cut[(y * 5 + x) * 4 + 3];
    expect(alphaAt(0, 0)).toBe(0);
    expect(alphaAt(4, 4)).toBe(0);
    expect(alphaAt(2, 2)).toBe(255);
    expect(cut.some((value, index) => index % 4 === 3 && value > 0)).toBe(true);
  });
});
