"use client";

/** One-click downloads and clipboard helpers (never gate an export). */

export async function downloadImage(url: string, baseName: string): Promise<void> {
  const response = await fetch(url, { cache: "force-cache" });
  if (!response.ok) throw new Error("That visual could not be downloaded.");
  const blob = await response.blob();
  const extension =
    blob.type === "image/jpeg" ? "jpg" : blob.type === "image/webp" ? "webp" : blob.type === "image/png" ? "png" : "img";
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = `${baseName.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 90) || "news-revamp"}.${extension}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 2_000);
}

export function downloadText(filename: string, value: string, type = "text/plain"): void {
  const url = URL.createObjectURL(new Blob([value], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 100);
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2_000);
}

export async function copyText(value: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const area = document.createElement("textarea");
  area.value = value;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}
