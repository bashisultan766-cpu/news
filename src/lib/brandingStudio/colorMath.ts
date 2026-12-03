/**
 * Deterministic colour maths for the agency-grade Brand Bible.
 *
 * Every number here is computed from the exact hex value — never authored by a
 * language model. Pure, client-safe and free of Node imports.
 */

export type Rgb = { r: number; g: number; b: number };
export type Cmyk = { c: number; m: number; y: number; k: number };
export type Hsb = { h: number; s: number; b: number };

const HEX = /^#?([0-9a-f]{6})$/i;

function channels(hex: string): Rgb | null {
  const match = typeof hex === "string" ? hex.trim().match(HEX) : null;
  if (!match) return null;
  const value = match[1]!;
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16),
  };
}

/** Exact 8-bit RGB channels, or null for a malformed hex string. */
export function hexToRgb(hex: string): Rgb | null {
  return channels(hex);
}

/** Print-ready CMYK percentages (0-100) using the standard RGB→CMYK formula. */
export function hexToCmyk(hex: string): Cmyk | null {
  const rgb = channels(hex);
  if (!rgb) return null;
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const k = 1 - Math.max(r, g, b);
  if (k >= 1) return { c: 0, m: 0, y: 0, k: 100 };
  const round = (value: number) => Math.round(value * 100);
  return {
    c: round((1 - r - k) / (1 - k)),
    m: round((1 - g - k) / (1 - k)),
    y: round((1 - b - k) / (1 - k)),
    k: round(k),
  };
}

/** Hue in degrees (0-359), saturation and brightness as percentages (0-100). */
export function hexToHsb(hex: string): Hsb | null {
  const rgb = channels(hex);
  if (!rgb) return null;
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const brightness = Math.round(max * 100);
  const saturation = max === 0 ? 0 : Math.round((delta / max) * 100);
  let hue = 0;
  if (delta > 0) {
    if (max === r) hue = 60 * (((g - b) / delta) % 6);
    else if (max === g) hue = 60 * ((b - r) / delta + 2);
    else hue = 60 * ((r - g) / delta + 4);
  }
  if (hue < 0) hue += 360;
  return { h: Math.round(hue) % 360, s: saturation, b: brightness };
}

/**
 * Tints (toward white) then shades (toward black), lightest to darkest, with
 * the base excluded. Linear channel mixing keeps the ramp exact and stable.
 */
export function generateTonalScale(hex: string, steps = 8): string[] {
  const rgb = channels(hex);
  if (!rgb) return [];
  const count = Math.max(2, Math.min(12, Math.floor(steps)));
  const tints = Math.ceil(count / 2);
  const shades = count - tints;
  const mix = (target: number, weight: number): string => {
    const channel = (value: number) =>
      Math.round(value + (target - value) * weight).toString(16).padStart(2, "0");
    return `#${channel(rgb.r)}${channel(rgb.g)}${channel(rgb.b)}`.toUpperCase();
  };
  const ramp: string[] = [];
  for (let index = tints; index >= 1; index -= 1) ramp.push(mix(255, index / (tints + 1)));
  for (let index = 1; index <= shades; index += 1) ramp.push(mix(0, index / (shades + 1)));
  return [...new Set(ramp)];
}
