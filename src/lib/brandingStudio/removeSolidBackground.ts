/** Pure pixel work for removing a solid logo background. No Canvas, no Node. */

export type Rgb = { r: number; g: number; b: number };

function at(data: Uint8ClampedArray, width: number, x: number, y: number): number {
  return (y * width + x) * 4;
}

/** Estimates the solid background colour from the four corners. */
export function detectCornerColor(data: Uint8ClampedArray, width: number, height: number): Rgb {
  const points = [
    at(data, width, 0, 0),
    at(data, width, width - 1, 0),
    at(data, width, 0, height - 1),
    at(data, width, width - 1, height - 1),
  ];
  let r = 0;
  let g = 0;
  let b = 0;
  for (const index of points) {
    r += data[index] ?? 0;
    g += data[index + 1] ?? 0;
    b += data[index + 2] ?? 0;
  }
  return { r: Math.round(r / 4), g: Math.round(g / 4), b: Math.round(b / 4) };
}

function distance(data: Uint8ClampedArray, index: number, bg: Rgb): number {
  const dr = (data[index] ?? 0) - bg.r;
  const dg = (data[index + 1] ?? 0) - bg.g;
  const db = (data[index + 2] ?? 0) - bg.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Clears alpha where pixels match the detected corner background.
 * A narrow feather band softens edges so the cutout does not look jagged.
 */
export function applySolidBackgroundCutout(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  tolerance = 34,
  feather = 12,
): Uint8ClampedArray {
  const output = new Uint8ClampedArray(data);
  const bg = detectCornerColor(data, width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = at(data, width, x, y);
      const d = distance(data, index, bg);
      if (d <= tolerance) {
        output[index + 3] = 0;
      } else if (d < tolerance + feather) {
        output[index + 3] = Math.round(((d - tolerance) / feather) * 255);
      }
    }
  }
  return output;
}
