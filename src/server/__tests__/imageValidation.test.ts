import { describe, expect, it } from "vitest";
import {
  ImageValidationError,
  decodeBase64Image,
  sniffImage,
  validateBase64Image,
  validateImageBytes,
} from "../imageValidation";

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";

function jpegBytes(): Uint8Array {
  const target = new Uint8Array(24);
  target.set([
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08,
    0x00, 100, 0x00, 200, 0x03, 0x01, 0x11, 0x00,
  ]);
  return target;
}

function webpBytes(): Uint8Array {
  const target = new Uint8Array(30);
  target.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  target.set([0x56, 0x50, 0x38, 0x4c], 12);
  target[20] = 0x2f;
  target[21] = 0x00;
  target[22] = 0x01;
  target[23] = 0x00;
  target[24] = 0x00;
  return target;
}

describe("strict image validation", () => {
  it("accepts a real PNG with parsed dimensions", () => {
    const result = validateBase64Image(PNG, "image/png");
    expect(result.mime).toBe("image/png");
    expect(result.width).toBe(1);
    expect(result.height).toBe(1);
  });

  it("accepts JPEG and WebP headers with dimensions", () => {
    expect(validateImageBytes(jpegBytes(), "image/jpeg")).toMatchObject({ width: 200, height: 100 });
    expect(validateImageBytes(webpBytes(), "image/webp")).toMatchObject({ width: 257, height: 1 });
    expect(sniffImage(jpegBytes())?.format).toBe("jpeg");
  });

  it("rejects content whose signature does not match the declared MIME", () => {
    const bytes = decodeBase64Image(PNG);
    expect(() => validateImageBytes(bytes, "image/jpeg")).toThrow(ImageValidationError);
    expect(() => validateImageBytes(new Uint8Array([1, 2, 3, 4]), "image/png")).toThrow(/not a valid/i);
  });

  it("rejects truncated images, invalid base64 and oversized dimensions", () => {
    const truncated = decodeBase64Image(PNG).slice(0, 20);
    expect(() => validateImageBytes(truncated, "image/png")).toThrow(/truncated/i);
    expect(() => decodeBase64Image("%%%not base64%%%")).toThrow(/not valid base64/i);
    expect(() => validateImageBytes(jpegBytes(), "image/jpeg", { maxWidth: 100 })).toThrow(/too wide/i);
    expect(() => validateImageBytes(jpegBytes(), "image/jpeg", { maxBytes: 8 })).toThrow(/too large/i);
  });

  it("accepts a data URL but keeps only its base64 payload", () => {
    const bytes = decodeBase64Image(`data:image/png;base64,${PNG}`);
    expect(bytes.length).toBeGreaterThan(8);
    expect(validateImageBytes(bytes, "image/png").format).toBe("png");
  });
});
