/**
 * Client-safe colour maths for the Brand Bible.
 * Every swatch shows HEX, RGB and print-ready CMYK plus an accessibility note.
 */

export type Rgb = { r: number; g: number; b: number };
export type Cmyk = { c: number; m: number; y: number; k: number };

const HEX = /^#[0-9a-f]{6}$/i;

export function hexToRgb(hex: string): Rgb | null {
  if (!HEX.test(hex)) return null;
  const value = hex.replace("#", "");
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16),
  };
}

export function rgbToCmyk({ r, g, b }: Rgb): Cmyk {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const k = 1 - Math.max(red, green, blue);
  if (k >= 1) return { c: 0, m: 0, y: 0, k: 100 };
  const round = (value: number) => Math.round(value * 100);
  return {
    c: round((1 - red - k) / (1 - k)),
    m: round((1 - green - k) / (1 - k)),
    y: round((1 - blue - k) / (1 - k)),
    k: round(k),
  };
}

function channelLuminance(value: number): number {
  const scaled = value / 255;
  return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  return 0.2126 * channelLuminance(rgb.r) + 0.7152 * channelLuminance(rgb.g) + 0.0722 * channelLuminance(rgb.b);
}

export function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

export function wcagNote(foreground: string, background: string): string {
  const ratio = contrastRatio(foreground, background);
  const level = ratio >= 7 ? "AAA" : ratio >= 4.5 ? "AA" : ratio >= 3 ? "AA large text only" : "fails AA";
  return `${ratio.toFixed(2)}:1 vs ${background.toUpperCase()} — ${level}`;
}

export function colorValues(hex: string): { rgb: Rgb; cmyk: Cmyk } | null {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  return { rgb, cmyk: rgbToCmyk(rgb) };
}

export function rgbText({ r, g, b }: Rgb): string {
  return `RGB ${r}, ${g}, ${b}`;
}

export function cmykText({ c, m, y, k }: Cmyk): string {
  return `CMYK ${c}/${m}/${y}/${k}`;
}
