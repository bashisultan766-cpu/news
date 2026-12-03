import { afterEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { fetchEditorialImage, normalizeReferenceImage } from "../referenceImage";

async function sourcePng(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 30, g: 60, b: 90 },
    },
  })
    .png()
    .toBuffer();
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("reference image acquisition", () => {
  it("follows a public redirect with hotlink headers and re-encodes to clean JPEG", async () => {
    const source = await sourcePng(220, 160);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "/image.png" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array(source), {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const image = await fetchEditorialImage("https://cdn.example.com/a.jpg", {
      referer: "https://news.example.com/story",
    });

    expect(image.mime).toBe("image/jpeg");
    expect(image.width).toBe(220);
    expect(image.height).toBe(160);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstInit = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(firstInit.headers).get("referer")).toBe("https://news.example.com/story");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("https://cdn.example.com/image.png");
  });

  it("rejects a redirect into a private address", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "http://127.0.0.1/private.png" },
        }),
      ),
    );

    await expect(fetchEditorialImage("https://cdn.example.com/a.jpg")).rejects.toThrow(/non-public/i);
  });

  it("rejects icons below the minimum editorial dimension", async () => {
    const source = await sourcePng(100, 100);
    await expect(normalizeReferenceImage(source)).rejects.toThrow(/100×100/);
  });
});
