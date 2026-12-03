/**
 * Capability-aware aspect-ratio enforcement for Cloudflare Workers AI.
 *
 * Models that accept width/height get exact dimensions in the REST payload.
 * Models that only accept {prompt, steps} (notably FLUX.1-schnell) get a PNG
 * crop/resize pass here so social posts still leave the server at the exact
 * target pixel dimensions. No external image library is used.
 */

import { deflateSync, inflateSync } from "node:zlib";
import type { AspectRatio } from "@/lib/brandingStudio/types";

export const RATIO_DIMENSIONS: Record<AspectRatio, { width: number; height: number }> = {
  "1:1": { width: 1024, height: 1024 },
  "4:5": { width: 768, height: 960 },
  "9:16": { width: 720, height: 1280 },
  "16:9": { width: 1280, height: 720 },
};

/** FLUX.1-schnell's REST endpoint accepts prompt + steps only. */
export function supportsDimensions(model: string): boolean {
  return !/schnell/i.test(model);
}

export function dimensionsFor(ratio: AspectRatio | undefined): { width: number; height: number } | null {
  return ratio ? RATIO_DIMENSIONS[ratio] ?? null : null;
}

type Png = { width: number; height: number; rgba: Uint8Array };

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function crcTable(): Uint32Array {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
}
const CRC = crcTable();

function crc32(buffer: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function decodePng(bytes: Uint8Array): Png | null {
  const buffer = Buffer.from(bytes);
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(SIGNATURE)) return null;
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat: Buffer[] = [];
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR" && length >= 13) {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8]!;
      colorType = data[9]!;
      interlace = data[12]!;
    } else if (type === "IDAT") {
      idat.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  if (!width || !height || bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) return null;
  if (idat.length === 0) return null;

  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch {
    return null;
  }
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) return null;
  const rgba = new Uint8Array(width * height * 4);
  let source = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[source]!;
    source += 1;
    const line = raw.subarray(source, source + stride);
    source += stride;
    for (let x = 0; x < stride; x += 1) {
      const value = line[x]!;
      const left = x >= channels ? line[x - channels]! : 0;
      const up = y > 0 ? rgba[(y - 1) * width * 4 + Math.floor(x / channels) * 4 + (x % channels)]! : 0;
      const upperLeft = y > 0 && x >= channels
        ? rgba[(y - 1) * width * 4 + Math.floor((x - channels) / channels) * 4 + ((x - channels) % channels)]!
        : 0;
      let restored = value;
      if (filter === 1) restored = value + left;
      else if (filter === 2) restored = value + up;
      else if (filter === 3) restored = value + Math.floor((left + up) / 2);
      else if (filter === 4) {
        const p = left + up - upperLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upperLeft);
        restored = value + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upperLeft);
      } else if (filter !== 0) return null;
      const rgbaIndex = y * width * 4 + Math.floor(x / channels) * 4 + (x % channels);
      rgba[rgbaIndex] = restored & 0xff;
    }
    if (channels === 3) {
      for (let x = 0; x < width; x += 1) rgba[y * width * 4 + x * 4 + 3] = 255;
    }
  }
  return { width, height, rgba };
}

export function encodePng(png: { width: number; height: number; rgba: Uint8Array }): Uint8Array {
  const stride = png.width * 4;
  const raw = Buffer.alloc((stride + 1) * png.height);
  for (let y = 0; y < png.height; y += 1) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(png.rgba.buffer, png.rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(png.width, 0);
  ihdr.writeUInt32BE(png.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const out = Buffer.concat([
    SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 6 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return new Uint8Array(out);
}

/** Centre-crop and nearest-resize to the exact target dimensions. */
export function frameToRatio(bytes: Uint8Array, mime: string, ratio: AspectRatio): {
  bytes: Uint8Array;
  mime: string;
  framed: boolean;
} {
  const target = RATIO_DIMENSIONS[ratio];
  if (mime !== "image/png") return { bytes, mime, framed: false };
  const png = decodePng(bytes);
  if (!png) return { bytes, mime, framed: false };
  const sourceRatio = png.width / png.height;
  const targetRatio = target.width / target.height;
  let cropW = png.width;
  let cropH = png.height;
  if (sourceRatio > targetRatio) cropW = Math.round(png.height * targetRatio);
  else cropH = Math.round(png.width / targetRatio);
  cropW = Math.max(1, Math.min(png.width, cropW - (cropW % 2)));
  cropH = Math.max(1, Math.min(png.height, cropH - (cropH % 2)));
  const startX = Math.floor((png.width - cropW) / 2);
  const startY = Math.floor((png.height - cropH) / 2);
  const output = new Uint8Array(target.width * target.height * 4);
  for (let y = 0; y < target.height; y += 1) {
    const sourceY = startY + Math.min(cropH - 1, Math.floor((y * cropH) / target.height));
    for (let x = 0; x < target.width; x += 1) {
      const sourceX = startX + Math.min(cropW - 1, Math.floor((x * cropW) / target.width));
      const from = (sourceY * png.width + sourceX) * 4;
      const to = (y * target.width + x) * 4;
      output[to] = png.rgba[from]!;
      output[to + 1] = png.rgba[from + 1]!;
      output[to + 2] = png.rgba[from + 2]!;
      output[to + 3] = png.rgba[from + 3]!;
    }
  }
  return { bytes: encodePng({ width: target.width, height: target.height, rgba: output }), mime, framed: true };
}
