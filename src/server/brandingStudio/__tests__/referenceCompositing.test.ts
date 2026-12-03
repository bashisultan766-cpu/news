import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { compositeReference, sharpAvailable } from "../imageProvider";

const LOGO = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";

describe("deterministic locked-logo compositing", () => {
  it("reports sharp availability from the local install", () => {
    expect(sharpAvailable()).toBe(true);
  });

  it("composites the real reference onto a text-only render", async () => {
    const base = await sharp({
      create: { width: 400, height: 300, channels: 3, background: "#ffffff" },
    }).png().toBuffer();
    const logo = await sharp({
      create: { width: 120, height: 120, channels: 4, background: { r: 12, g: 34, b: 56, alpha: 1 } },
    }).png().toBuffer();
    const output = await compositeReference(
      { bytes: new Uint8Array(base), mime: "image/png", model: "test" },
      { mime: "image/png", bytes: new Uint8Array(logo) },
    );
    expect(output).not.toBeNull();
    const metadata = await sharp(output!).metadata();
    expect(metadata.width).toBe(400);
    expect(metadata.height).toBe(300);
    // The composite is a new image, not the untouched base.
    expect(Buffer.from(output!).equals(base)).toBe(false);
  });

  it("fails honestly when the base image is not decodable", async () => {
    const output = await compositeReference(
      { bytes: new Uint8Array([1, 2, 3]), mime: "image/png", model: "test" },
      { mime: "image/png", bytes: new Uint8Array(Buffer.from(LOGO, "base64")) },
    );
    expect(output).toBeNull();
  });
});
