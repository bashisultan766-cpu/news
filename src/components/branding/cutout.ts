"use client";

import { applySolidBackgroundCutout } from "@/lib/brandingStudio/removeSolidBackground";

/** Decodes a generated logo, removes its solid background and returns a PNG blob. */
export async function makeTransparentCutout(url: string): Promise<Blob> {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = url;
  await image.decode();

  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas is unavailable in this browser.");
  context.drawImage(image, 0, 0);

  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const cut = applySolidBackgroundCutout(pixels.data, canvas.width, canvas.height);
  pixels.data.set(cut);
  context.putImageData(pixels, 0, 0);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode the transparent PNG."));
    }, "image/png");
  });
}
