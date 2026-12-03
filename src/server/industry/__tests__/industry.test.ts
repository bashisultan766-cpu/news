import { describe, expect, it } from "vitest";
import { registerIndustryProfile } from "@/lib/industry/taxonomy";
import { classifyIndustry } from "../classify";
import { buildIndustryBlock, withIndustryGuidance } from "../guidance";
import { buildSuggestPrompt } from "@/server/brandingStudio/nameSuggestions";

describe("industry classification", () => {
  it("identifies a performance sportswear niche and its subcategories", () => {
    const result = classifyIndustry({
      industry: "Performance sportswear",
      products: "Football boots, training apparel and team kits",
      audience: "Athletes and amateur clubs",
      market: "UK",
    });
    expect(result.profile.id).toBe("sportswear");
    expect(result.confidence).toBeGreaterThan(0.6);
    expect(result.profile.subcategories).toContain("athletic footwear");
    expect(result.profile.applications.join(" ")).toMatch(/jersey|shoe box/i);
  });

  it("distinguishes healthcare from technology", () => {
    const dental = classifyIndustry({ industry: "Dental clinic", description: "Patient care and appointments" });
    const saas = classifyIndustry({ industry: "SaaS platform", description: "Analytics dashboard for teams" });
    expect(dental.profile.id).toBe("healthcare");
    expect(saas.profile.id).toBe("technology");
    expect(dental.profile.regulatoryNotes.join(" ")).toMatch(/clinical/i);
  });

  it("reports low confidence and a clarifying question for ambiguous names", () => {
    const result = classifyIndustry({ industry: "Orion", description: "A new venture" });
    expect(result.profile.id).toBe("general-business");
    expect(result.needsConfirmation).toBe(true);
    expect(result.clarifyingQuestion).toContain("What does this business sell");
  });

  it("supports user-defined sectors", () => {
    registerIndustryProfile({
      id: "custom-beeswax",
      label: "Beeswax wraps",
      parent: "Sustainable home",
      niche: "reusable food wraps",
      keywords: ["beeswax wrap", "reusable food wrap"],
      subcategories: ["kitchen wrap"],
      businessModels: ["direct-to-consumer"],
      audienceMotivations: ["sustainability"],
      visualCodes: ["natural texture"],
      clichesToAvoid: ["generic bee"],
      paletteGuidance: "Warm natural tones.",
      typographyGuidance: "Legible humanist sans.",
      regulatoryNotes: [],
      researchQueries: ["beeswax wrap market"],
      namingTerritories: ["wrap", "fresh"],
      applications: ["kitchen wrap"],
    });
    const result = classifyIndustry({ industry: "Beeswax wraps", description: "Reusable food wrap" });
    expect(result.profile.id).toBe("custom-beeswax");
    expect(result.custom).toBe(true);
  });
});

describe("industry guidance injection", () => {
  it("includes clichés, regulations and research queries in guidance", () => {
    const block = buildIndustryBlock(
      classifyIndustry({ industry: "Dental practice", description: "Patient appointments" }),
      "research",
    );
    expect(block).toContain("BAN THESE CLICHÉS");
    expect(block).toContain("generic tooth");
    expect(block).toContain("LIVE RESEARCH QUERIES");
    expect(block).toContain("REGULATORY / CLAIM LIMITS");
  });

  it("appends guidance to an existing prompt", () => {
    const prompt = withIndustryGuidance("BASE PROMPT", { industry: "Luxury fashion" }, "identity");
    expect(prompt.startsWith("BASE PROMPT")).toBe(true);
    expect(prompt).toContain("INFERRED INDUSTRY");
  });

  it("adds naming territories to the naming prompt", () => {
    const prompt = buildSuggestPrompt({
      description: "Premium football boots and training kit",
      industry: "Sportswear",
      audience: "Athletes",
    });
    expect(prompt).toContain("NAMING TERRITORIES");
    expect(prompt).toContain("motion");
  });
});
