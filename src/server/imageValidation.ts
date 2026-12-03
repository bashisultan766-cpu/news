/**
 * Strict, dependency-free image validation.
 *
 * Every uploaded or referenced image is checked before it reaches the disk or
 * a provider:
 *  - strict base64 (no silently ignored characters),
 *  - magic-byte signature must match the declared MIME,
 *  - byte and dimension caps,
 *  - animated WebP rejected unless explicitly allowed.
 *
 * Dimensions are read from the container headers (PNG IHDR, JPEG SOF, WebP
 * VP8/VP8L/VP8X) without decoding pixels.
 */

export type ImageMime = "image/png" | "image/jpeg" | "image/webp";

export type ImageLimits = {
  maxBytes?: number;
  maxWidth?: number;
  maxHeight?: number;
  allowAnimated?: boolean;
};

export type ValidatedImage = {
  mime: ImageMime;
  bytes: Uint8Array;
  width?: number;
  height?: number;
  format: "png" | "jpeg" | "webp";
};

export class ImageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageValidationError";
  }
}

export const DEFAULT_IMAGE_LIMITS: Required<Omit<ImageLimits, "allowAnimated">> & { allowAnimated: boolean } = {
  maxBytes: 12_000_000,
  maxWidth: 8192,
  maxHeight: 8192,
  allowAnimated: false,
};

const MIMES: readonly ImageMime[] = ["image/png", "image/jpeg", "image/webp"];

export function isImageMime(value: unknown): value is ImageMime {
  return typeof value === "string" && (MIMES as readonly string[]).includes(value.toLowerCase());
}

function normalizeMime(value: string): ImageMime {
  const mime = value.trim().toLowerCase();
  if (!isImageMime(mime)) throw new ImageValidationError("Unsupported image type.");
  return mime;
}

/** Decode base64 with an explicit alphabet/length check and a hard size cap. */
export function decodeBase64Image(input: string, maxBytes = DEFAULT_IMAGE_LIMITS.maxBytes): Uint8Array {
  if (typeof input !== "string") throw new ImageValidationError("No image data was provided.");
  let value = input.trim();
  // Accept a data URL, but only the base64 form and only for an image MIME.
  const dataUrl = /^data:(image\/(?:png|jpeg|webp));base64,(.*)$/is.exec(value);
  if (dataUrl) value = dataUrl[2]!;
  value = value.replace(/\s+/g, "");
  if (!value) throw new ImageValidationError("No image data was provided.");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw new ImageValidationError("The image data is not valid base64.");
  }
  const padded = value.length % 4 === 0 ? value : value.padEnd(value.length + (4 - (value.length % 4)), "=");
  if (padded.length % 4 !== 0) throw new ImageValidationError("The image data is not valid base64.");
  const estimated = Math.floor((padded.length * 3) / 4);
  if (estimated > maxBytes + 3) throw new ImageValidationError("The image is too large.");
  const bytes = new Uint8Array(Buffer.from(padded, "base64"));
  if (bytes.length === 0) throw new ImageValidationError("No image data was provided.");
  if (bytes.length > maxBytes) throw new ImageValidationError("The image is too large.");
  return bytes;
}

function pngDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 24) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(12) !== 0x49484452) return undefined; // "IHDR"
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : undefined;
}

function jpegDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    let marker = bytes[offset + 1]!;
    while (marker === 0xff) {
      offset += 1;
      marker = bytes[offset + 1] ?? 0;
    }
    offset += 2;
    // Standalone markers carry no length.
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;
    if (offset + 2 > bytes.length) return undefined;
    const length = (bytes[offset]! << 8) | bytes[offset + 1]!;
    if (length < 2) return undefined;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      if (offset + 7 >= bytes.length) return undefined;
      const height = (bytes[offset + 3]! << 8) | bytes[offset + 4]!;
      const width = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      return width > 0 && height > 0 ? { width, height } : undefined;
    }
    offset += length;
  }
  return undefined;
}

function webpDimensions(
  bytes: Uint8Array,
): { width: number; height: number; animated: boolean } | undefined {
  if (bytes.length < 30) return undefined;
  const chunk = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (chunk === "VP8X") {
    const flags = bytes[20]!;
    const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
    const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
    return { width, height, animated: (flags & 0x02) !== 0 };
  }
  if (chunk === "VP8L") {
    if (bytes[20] !== 0x2f || bytes.length < 25) return undefined;
    const b1 = bytes[21]!;
    const b2 = bytes[22]!;
    const b3 = bytes[23]!;
    const b4 = bytes[24]!;
    // 14-bit width-1 then 14-bit height-1, little-endian bit packing.
    const width = 1 + (((b2 & 0x3f) << 8) | b1);
    const height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
    return { width, height, animated: false };
  }
  if (chunk === "VP8 ") {
    if (bytes.length < 30 || bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return undefined;
    const width = view.getUint16(26, true) & 0x3fff;
    const height = view.getUint16(28, true) & 0x3fff;
    return { width, height, animated: false };
  }
  return undefined;
}

export function sniffImage(bytes: Uint8Array): {
  mime: ImageMime;
  format: "png" | "jpeg" | "webp";
  width?: number;
  height?: number;
  animated?: boolean;
} | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return { mime: "image/png", format: "png", ...(pngDimensions(bytes) ?? {}) };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", format: "jpeg", ...(jpegDimensions(bytes) ?? {}) };
  }
  if (bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    const dims = webpDimensions(bytes);
    return { mime: "image/webp", format: "webp", ...(dims ?? {}) };
  }
  return null;
}

export function validateImageBytes(
  bytes: Uint8Array,
  declaredMime: string,
  limits: ImageLimits = {},
): ValidatedImage {
  const effective = { ...DEFAULT_IMAGE_LIMITS, ...limits };
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    throw new ImageValidationError("No image data was provided.");
  }
  if (bytes.length > effective.maxBytes) throw new ImageValidationError("The image is too large.");
  const declared = normalizeMime(declaredMime);
  const sniffed = sniffImage(bytes);
  if (!sniffed) throw new ImageValidationError("The file is not a valid PNG, JPEG or WebP image.");
  if (sniffed.mime !== declared) {
    throw new ImageValidationError("The image contents do not match the declared file type.");
  }
  if (sniffed.animated && !effective.allowAnimated) {
    throw new ImageValidationError("Animated images are not supported.");
  }
  if (sniffed.width === undefined || sniffed.height === undefined) {
    throw new ImageValidationError("The image is truncated or has unreadable dimensions.");
  }
  if (sniffed.width > effective.maxWidth) {
    throw new ImageValidationError("The image is too wide.");
  }
  if (sniffed.height > effective.maxHeight) {
    throw new ImageValidationError("The image is too tall.");
  }
  return {
    mime: sniffed.mime,
    bytes,
    ...(sniffed.width !== undefined ? { width: sniffed.width } : {}),
    ...(sniffed.height !== undefined ? { height: sniffed.height } : {}),
    format: sniffed.format,
  };
}

export function validateBase64Image(
  base64: string,
  declaredMime: string,
  limits: ImageLimits = {},
): ValidatedImage {
  const effective = { ...DEFAULT_IMAGE_LIMITS, ...limits };
  const bytes = decodeBase64Image(base64, effective.maxBytes);
  return validateImageBytes(bytes, declaredMime, effective);
}
