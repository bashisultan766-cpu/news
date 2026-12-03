import { describe, expect, it } from "vitest";
import { collectReferencedAssetIds } from "../assetStorage";
import { preserveLockedLogo } from "../harness/orchestrator";
import type { ChatLogo } from "@/lib/brandingStudio/studioTypes";
import type { GeneratedAsset } from "@/lib/brandingStudio/types";

function logo(id: string, technique: ChatLogo["technique"]): ChatLogo {
  return { id, technique } as ChatLogo;
}

describe("locked logo preservation", () => {
  it("replaces the same technique lane with the approved master", () => {
    const locked = logo("logo_master", "interlocking");
    const fresh = [
      logo("new_1", "interlocking"),
      logo("new_2", "negative-space"),
      logo("new_3", "pictorial"),
    ];
    const result = preserveLockedLogo(fresh, locked);
    expect(result.map((item) => item.id)).toEqual(["logo_master", "new_2", "new_3"]);
    expect(result.find((item) => item.id === "logo_master")).toBe(locked);
  });

  it("keeps the master when its technique was not regenerated", () => {
    const locked = logo("logo_master", "stencil");
    const result = preserveLockedLogo([logo("a", "pictorial"), logo("b", "modular-emblem")], locked);
    expect(result.some((item) => item.id === "logo_master")).toBe(true);
    expect(result).toHaveLength(2);
  });

  it("returns a copy when nothing is locked", () => {
    const fresh = [logo("a", "pictorial")];
    const result = preserveLockedLogo(fresh, undefined);
    expect(result).not.toBe(fresh);
    expect(result).toEqual(fresh);
  });
});

describe("reference-aware asset retention", () => {
  const asset = (id: string): GeneratedAsset => ({
    id,
    url: `/api/branding/assets/${id}`,
    mime: "image/png",
    bytes: 10,
    createdAt: "2026-01-01T00:00:00.000Z",
  });

  it("collects ids from chats, projects, versions and cutouts", () => {
    const chat = JSON.stringify({
      brands: [{
        lockedLogoId: "logo_1",
        logos: [{ asset: asset("asset_locked") }],
        collateral: [{ versions: [{ asset: asset("asset_version") }] }],
      }],
    });
    const project = JSON.stringify({ kit: { logo: asset("asset_project") } });
    const refs = collectReferencedAssetIds(
      [chat, project],
      [asset("asset_locked"), { ...asset("asset_cutout"), cutoutFor: "asset_locked", cutoutUrl: "/api/branding/assets/asset_cutout" }],
    );
    expect(refs.has("asset_locked")).toBe(true);
    expect(refs.has("asset_version")).toBe(true);
    expect(refs.has("asset_project")).toBe(true);
    expect(refs.has("asset_cutout")).toBe(true);
    expect(refs.has("asset_unused")).toBe(false);
  });
});
