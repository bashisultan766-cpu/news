/**
 * Sub-Agent 6 — Social Campaign Director.
 *
 * Takes the locked Brand DNA plus a campaign brief and returns a multi-format
 * campaign set: platform ratios, layout variations, headline hierarchy, CTA,
 * caption, hashtags and the matching Cloudflare visual prompt.
 */

import { randomUUID } from "node:crypto";
import type { AspectRatio } from "@/lib/brandingStudio/types";
import type { BrandDNA, SocialCampaignPost } from "@/lib/brandingStudio/studioTypes";
import { BrandingError } from "../../errors";
import { GeminiClient } from "../../geminiClient";
import { loadSkills, type SkillId } from "../skillRegistry";
import { LOCKED_LOGO_MANDATE } from "./collateralArtDirector";
import { asRecord, str, arrSchema, objSchema, strSchema } from "./agentUtils";

const SKILLS: SkillId[] = ["social-art-direction", "cloudflare-prompting", "brand-color", "supergraphics", "modern-2026"];

const SYSTEM = [
  "You are the Social Campaign Director inside an agency-grade branding harness.",
  "You build campaign systems, not one-off posters: one visual grammar across ratios.",
  "Return one JSON object only. No markdown.",
  "Never invent prices, links, awards, statistics or claims.",
].join(" ");

const CAMPAIGN_SCHEMA = objSchema("Multi-ratio social campaign system", {
  posts: arrSchema("One complete post per requested ratio", objSchema("Campaign post", {
    ratio: strSchema("1:1|4:5|9:16|16:9"),
    layout: strSchema("Layout type"),
    headline: strSchema("Maximum seven words"),
    subhead: strSchema("One sentence"),
    cta: strSchema("Verb + object, maximum four words"),
    caption: strSchema("Hook, 1-2 short paragraphs, CTA and hashtags"),
    hashtags: arrSchema("4-8 relevant hashtags", strSchema("#tag")),
    prompt: strSchema("Model-calibrated image prompt with ratio composition and exact hex placement"),
  })),
});

const LAYOUTS = [
  "Hero Product / Service",
  "Bold Typographic Statement",
  "Feature & Facility Highlight",
  "Promotional Announcement",
] as const;

export const RATIO_GUIDES: Record<AspectRatio, string> = {
  "1:1": "Instagram square 1080×1080. One focal mass, centred lockup, 80 px inner margin.",
  "4:5": "Instagram portrait 1080×1350. Taller field, focal mass upper-middle, 90 px margin, headline below.",
  "9:16": "Reels / Stories 1080×1920. 220 px top and 320 px bottom safe area; logo upper third, headline middle, CTA lower third.",
  "16:9": "LinkedIn / Facebook / X landscape 1200×675. Mark in one third, headline in the opposite third, 64 px margin.",
};

export type CampaignPlan = {
  ratio: AspectRatio;
  layout: string;
  headline: string;
  subhead: string;
  cta: string;
  caption: string;
  hashtags: string[];
  prompt: string;
};

function parsePlans(
  raw: unknown,
  ratios: AspectRatio[],
  variations: number,
): CampaignPlan[] {
  const row = asRecord(raw);
  const list = Array.isArray(row?.posts) ? row.posts : [];
  const allowed = new Set(ratios);
  const plans: CampaignPlan[] = [];
  for (const item of list) {
    const entry = asRecord(item);
    if (!entry) continue;
    const ratio = str(entry.ratio, 10) as AspectRatio;
    if (!allowed.has(ratio)) continue;
    const plan: CampaignPlan = {
      ratio,
      layout: str(entry.layout, 80) || "Hero Product / Service",
      headline: str(entry.headline, 100),
      subhead: str(entry.subhead, 220),
      cta: str(entry.cta, 80),
      caption: str(entry.caption, 1400),
      hashtags: Array.isArray(entry.hashtags)
        ? entry.hashtags
            .filter((tag): tag is string => typeof tag === "string" && /^#[A-Za-z0-9_]{2,40}$/.test(tag.trim()))
            .map((tag) => tag.trim())
            .slice(0, 10)
        : [],
      prompt: str(entry.prompt, 1800),
    };
    if (plan.headline.length < 2 || plan.caption.length < 24 || plan.prompt.length < 60) continue;
    plans.push(plan);
  }
  const want = Math.min(6, ratios.length * variations);
  if (plans.length < want) {
    throw new BrandingError(
      "error",
      `The Social Campaign Director returned ${plans.length} of ${want} complete posts. Nothing was sent to the image engine.`,
      502,
    );
  }
  return plans.slice(0, want);
}

export function buildCampaignPrompt(input: {
  dna: BrandDNA;
  brandName: string;
  audience: string;
  facilities: string;
  ratios: AspectRatio[];
  variations: number;
  instructions: string;
  skills: string;
  feedback?: string[];
  hasLockedLogoReference?: boolean;
}): string {
  const layouts = Array.from({ length: Math.min(6, input.ratios.length * input.variations) }, (_, index) => LAYOUTS[index % LAYOUTS.length]);
  return [
    input.skills,
    "Return ONLY JSON:",
    `{"posts":[{"ratio":"1:1|4:5|9:16|16:9","layout":"...","headline":"...","subhead":"...","cta":"...","caption":"...","hashtags":["#..."],"prompt":"..."}]}`,
    `Generate ${layouts.length} posts. Planned layouts in order: ${layouts.join(" | ")}.`,
    `Ratios requested: ${input.ratios.join(", ")}. Cover every requested ratio${input.variations > 1 ? ` with ${input.variations} layout variation(s) each` : ""}.`,
    "RATIO RULES:",
    ...input.ratios.map((ratio) => `- ${ratio}: ${RATIO_GUIDES[ratio]}`),
    "Each prompt must include: the ratio composition, one focal subject, the brand's supergraphic used deliberately, exact palette hexes, editorial hierarchy, clean copy space, flat graphic/studio quality, and specific negatives.",
    "PALETTE & EDITORIAL FINISH: use only exact Brand DNA hexes and one locked backdrop; matte, tactile editorial surfaces, softbox light, grounded shadow and generous negative space. No neon, no gradient, no cluttered stock-photo look, no off-palette pastels.",
    ...(input.hasLockedLogoReference ? [LOCKED_LOGO_MANDATE] : []),
    "Headline ≤ 7 words. Subhead one sentence. CTA verb + object, ≤ 4 words. Caption: hook + 1-2 short paragraphs + CTA.",
    "Hashtags: 4-8 relevant tags, no invented places or claims.",
    `Brand: ${input.brandName}. ${input.dna.strategy.positioning}`,
    `Audience brief: ${input.audience || input.dna.strategy.audience}`,
    `Facilities / services to feature: ${input.facilities || "the brand's core offer"}`,
    `Palette: ${input.dna.colors.map((color) => `${color.role} ${color.hex} (${color.usage})`).join("; ")}.`,
    `60-30-10: ${input.dna.colorUsage.rule}`,
    `Supergraphic: ${input.dna.shapes.supergraphic}`,
    `Type: ${input.dna.typography.display} display / ${input.dna.typography.heading} heading / ${input.dna.typography.body} body.`,
    `Voice: ${input.dna.voice}`,
    input.instructions
      ? `USER TRAINING RULES (persistent for this chat, obey them): ${input.instructions}`
      : "No extra training rules.",
    input.feedback?.length
      ? `SOCIAL CRITIC REBUILD FEEDBACK (fix every point from scratch): ${input.feedback.join(" | ")}`
      : "",
  ].filter(Boolean).join("\n");
}

export async function socialCampaignDirector(
  input: {
    dna: BrandDNA;
    brandName: string;
    audience?: string;
    facilities?: string;
    ratios: AspectRatio[];
    variations?: number;
    instructions?: string;
    feedback?: string[];
    lessons?: string;
    /** Locked logo bytes are attached to every render in this campaign. */
    hasLockedLogoReference?: boolean;
  },
  deps: { client?: GeminiClient } = {},
): Promise<{ plans: CampaignPlan[]; model: string }> {
  const client = deps.client ?? new GeminiClient();
  const baseSkills = await loadSkills(SKILLS);
  const skills = [baseSkills, input.lessons, input.instructions ? `USER TRAINING RULES: ${input.instructions}` : ""]
    .filter(Boolean).join("\n");
  const variations = input.variations === 2 ? 2 : 1;
  const result = await client.json<unknown>({
    name: "social-campaign",
    system: input.hasLockedLogoReference ? `${SYSTEM} ${LOCKED_LOGO_MANDATE}` : SYSTEM,
    schema: CAMPAIGN_SCHEMA,
    prompt: buildCampaignPrompt({
      dna: input.dna,
      brandName: input.brandName,
      audience: input.audience ?? "",
      facilities: input.facilities ?? "",
      ratios: input.ratios,
      variations,
      instructions: input.instructions ?? "",
      skills,
      feedback: input.feedback,
      hasLockedLogoReference: input.hasLockedLogoReference,
    }),
    temperature: 0.6,
    parse: (raw) => (asRecord(raw) ? raw : null),
  });
  const plans = parsePlans(result.value, input.ratios, variations);
  return { plans, model: result.model };
}

/** Honest error row for one failed campaign visual. */
export function failedCampaignPost(plan: CampaignPlan, note: string): SocialCampaignPost {
  return {
    id: `post_${randomUUID()}`,
    ratio: plan.ratio,
    layout: plan.layout,
    headline: plan.headline,
    subhead: plan.subhead,
    cta: plan.cta,
    caption: plan.caption,
    hashtags: plan.hashtags,
    prompt: plan.prompt,
    asset: null,
    status: "error",
    note: note.slice(0, 400),
    createdAt: new Date().toISOString(),
  };
}
