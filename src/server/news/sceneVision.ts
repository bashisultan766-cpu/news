/**
 * Vision-guided scene reconstruction for the News Revamp visual pipeline.
 *
 * This module never invents a scene. It extracts objective, visible evidence
 * from a reference photograph, or a strictly fact-bound scene brief from the
 * article text when no usable reference exists. Style, mood and camera language
 * are described only as they appear in the evidence, never imposed from a
 * template.
 */

import type { EditorialScene } from "@/lib/news/types";
import { env } from "@/server/env";
import { generateJson, generateVisionJson } from "@/server/brandingStudio/gemini";
import { normalizeEditorialScene } from "./normalize";
import type { EditorialImage } from "./referenceImage";

const SCENE_TIMEOUT_MS = 30_000;

const SCENE_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  properties: {
    scene: { type: "STRING" },
    cameraFraming: { type: "STRING" },
    setting: { type: "STRING" },
    lighting: { type: "STRING" },
    subjects: { type: "STRING" },
    action: { type: "STRING" },
    wardrobe: { type: "STRING" },
    weather: { type: "STRING" },
    crowd: { type: "STRING" },
    palette: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: [
    "scene",
    "cameraFraming",
    "setting",
    "lighting",
    "subjects",
    "action",
    "wardrobe",
    "weather",
    "crowd",
  ],
};

export type SceneAnalysis = {
  scene: EditorialScene;
  model: string;
};

const VISION_RULES = [
  "You are a forensic visual describer for an editorial image pipeline.",
  "Describe the attached photograph only as objective visible evidence. It is evidence, not a story to embellish.",
  "",
  "NON-NEGOTIABLE RULES:",
  "- Never invent anything that is not visible. Do not guess unverified identities, nationalities, relationships, politics or events.",
  "- Describe only people, objects, architecture and landscape that are actually visible. Never add props, furniture, equipment, signage, set dressing or staging that you cannot see.",
  "- If clothing carries a logo, sponsor or readable text, describe its colour, shape and placement only. Do not reproduce the wordmark.",
  "- Record the camera framing and angle, lens perspective, subject count, poses and actions, setting, lighting, time of day, weather, crowd density and behaviour, wardrobe and dominant colours.",
  "",
  "FACIAL & IDENTITY PRESERVATION (critical for accurate likeness; never render generic strangers):",
  "- For EVERY prominent person, explicitly capture exact visual appearance so a text-to-image model reproduces the exact same individual, not a generic or swapped face: apparent age; ethnicity; facial geometry and bone structure; eye colour, shape and spacing; nose; mouth; skin tone; hair colour, length, texture and style; facial hair; glasses; expression; distinguishing marks; build and height proportions; wardrobe colours.",
  "- If a person is a recognizable public figure or specific individual AND the visible evidence together with the provided article context (story, caption, alt text, surrounding context) verifies it, explicitly state their verified public identity in the `scene` and `subjects` fields: name plus verified role, title, team or organisation. This applies in editorial news context to leaders, athletes, artists, officials, politicians and other public figures.",
  "- Verified identity must be supported by the visible evidence or provided context; never guess or hallucinate a name. An ordinary person who is not verifiably identified is described visually only.",
  "- Personal identity is not a trademark: do not strip verified identity facts from the description. Still never reproduce readable third-party branding, logos, watermarks, broadcaster bugs, agency stamps, sponsor marks or team wordmarks in the output, and never reproduce readable lettering.",
  "",
  "Return one dense `scene` paragraph plus the structured fields. The paragraph must contain every visible fact — including every prominent person's exact facial appearance and any verified public identity — needed to recreate the same action, setting and composition without the source image.",
].join("\n");

const CONTEXT_RULES = [
  "You are a visual scene planner for an editorial image pipeline.",
  "Build one filmable scene brief using only the verified facts below. Use no knowledge from outside those facts.",
  "",
  "NON-NEGOTIABLE RULES:",
  "- Never invent a name, brand, team, sponsor, publisher, location, date, weather, crowd size, action or object.",
  "- Never add props, furniture, equipment, signage, staging or set dressing that the facts do not state.",
  "- If the facts do not describe a visual scene, describe a neutral real environment directly implied by them and leave people out of frame.",
  "- The result must be a single still image, not a sequence, infographic, collage or typographic layout.",
  "",
  "FACIAL & IDENTITY PRESERVATION (critical for accurate likeness; never render generic strangers):",
  "- For EVERY prominent person stated in the facts, capture exact visual appearance: apparent age; ethnicity; facial geometry and bone structure; eyes; nose; mouth; skin tone; hair; facial hair; glasses; expression; build; wardrobe colours.",
  "- If the facts verify a recognizable public figure or specific individual (name plus role, title or team), keep that verified public identity in the description for accurate likeness; never invent an identity for an unnamed or unknown person.",
  "- Never include readable brand names, team wordmarks, logos, sponsor marks, watermarks or readable text in the render; replace them with neutral non-readable detail. Personal identity facts are not a trademark.",
  "",
  "Return one dense `scene` paragraph plus the structured fields.",
].join("\n");

const VISION_SYSTEM =
  "You describe photographs objectively for a re-visualisation pipeline. " +
  "You never invent facts or props. You never guess identities; you report a person's identity only when it is verified by the visible evidence and the provided context, and you always capture every prominent person's exact facial appearance.";

const CONTEXT_SYSTEM =
  "You convert verified reporting into objective, filmable scene evidence. " +
  "You never invent facts, people, brands, locations or props. Verified public identity named in the facts is preserved for accurate likeness; nothing is invented.";

function textValue(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Extract visible scene evidence from the original article photograph. */
export async function describeEditorialScene(
  image: EditorialImage,
  context: {
    storyHeadline: string;
    storySummary: string;
    sourceAlt?: string;
    sourceCaption?: string;
    surroundingContext?: string;
    role: "cover" | "inline";
  },
  signal?: AbortSignal,
): Promise<SceneAnalysis> {
  const prompt = [
    VISION_RULES,
    "",
    `STORY: ${textValue(context.storyHeadline, 300)}`,
    `PLACEMENT: ${context.role === "cover" ? "article cover" : "inline article visual"}`,
    `SOURCE ALT TEXT: ${textValue(context.sourceAlt, 500) || "(none)"}`,
    `SOURCE CAPTION: ${textValue(context.sourceCaption, 500) || "(none)"}`,
    `SURROUNDING ARTICLE CONTEXT: ${textValue(context.surroundingContext, 1400) || "(none)"}`,
    `STORY SUMMARY: ${textValue(context.storySummary, 900)}`,
  ].join("\n");

  try {
    const result = await generateVisionJson<unknown>(
      {
        label: "news-scene-vision",
        contents: prompt,
        image,
        responseSchema: SCENE_SCHEMA,
        temperature: 0.2,
        maxOutputTokens: 1800,
        systemInstruction: VISION_SYSTEM,
      },
      { ...(signal ? { signal } : {}), timeoutMs: SCENE_TIMEOUT_MS },
    );
    const scene = normalizeEditorialScene(result.value);
    if (!scene) throw new Error("The vision model returned no usable scene evidence.");
    return { scene, model: result.model };
  } catch (geminiError) {
    // Vision analysis must not fail on image-quota exhaustion. Gemini
    // text/vision quota is separate from image quota; if every key is still
    // unavailable, an explicitly configured OpenRouter vision model is tried
    // before surfacing the honest failure.
    const fallback = await describeEditorialSceneOpenRouter(image, prompt, signal);
    if (fallback) return fallback;
    throw geminiError;
  }
}

/**
 * Optional configured OpenRouter vision fallback. Only active when both
 * `OPENROUTER_API_KEY` and `OPENROUTER_VISION_MODEL` are set; no model id is
 * ever invented. Returns `null` on any failure so the caller surfaces the
 * original honest error.
 */
async function describeEditorialSceneOpenRouter(
  image: EditorialImage,
  prompt: string,
  signal?: AbortSignal,
): Promise<SceneAnalysis | null> {
  const apiKey = env("OPENROUTER_API_KEY");
  const model = env("OPENROUTER_VISION_MODEL");
  if (!apiKey || !model) return null;
  const baseUrl = (env("OPENROUTER_BASE_URL") ?? "https://openrouter.ai/api/v1").replace(/\/+$/, "");
  try {
    const mime = image.mime;
    const dataUrl = `data:${mime};base64,${Buffer.from(image.bytes).toString("base64")}`;
    const timeout = AbortSignal.timeout(SCENE_TIMEOUT_MS);
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 1800,
        messages: [
          { role: "system", content: VISION_SYSTEM },
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: dataUrl } },
            ],
          },
        ],
        response_format: { type: "json_schema", json_schema: { name: "editorial_scene", schema: SCENE_SCHEMA } },
      }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) return null;
    const payload: unknown = await response.json().catch(() => null);
    const root = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const choices = Array.isArray(root.choices) ? root.choices : [];
    const first = choices[0] && typeof choices[0] === "object" ? (choices[0] as Record<string, unknown>) : {};
    const message = first.message && typeof first.message === "object" ? (first.message as Record<string, unknown>) : {};
    const content = typeof message.content === "string" ? message.content : "";
    if (!content.trim()) return null;
    const cleaned = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    const value: unknown = JSON.parse(cleaned);
    const scene = normalizeEditorialScene(value);
    if (!scene) return null;
    return { scene, model };
  } catch {
    return null;
  }
}

/** Build a fact-bound scene brief when no usable reference photograph exists. */
export async function describeSceneFromContext(
  context: {
    storyHeadline: string;
    storySummary: string;
    sourceAlt?: string;
    sourceCaption?: string;
    surroundingContext?: string;
    role: "cover" | "inline";
    index: number;
  },
  signal?: AbortSignal,
): Promise<SceneAnalysis> {
  const prompt = [
    CONTEXT_RULES,
    "",
    `STORY: ${textValue(context.storyHeadline, 300)}`,
    `PLACEMENT: ${context.role === "cover" ? "article cover" : `inline article visual ${context.index}`}`,
    `VERIFIED SUMMARY: ${textValue(context.storySummary, 1200) || "(none)"}`,
    `ARTICLE CONTEXT: ${textValue(context.surroundingContext, 1600) || "(none)"}`,
    `SOURCE ALT TEXT: ${textValue(context.sourceAlt, 500) || "(none)"}`,
    `SOURCE CAPTION: ${textValue(context.sourceCaption, 500) || "(none)"}`,
  ].join("\n");

  const result = await generateJson<unknown>(
    {
      label: "news-scene-context",
      contents: prompt,
      responseSchema: SCENE_SCHEMA,
      temperature: 0.3,
      maxOutputTokens: 1600,
      systemInstruction: CONTEXT_SYSTEM,
    },
    { ...(signal ? { signal } : {}), timeoutMs: SCENE_TIMEOUT_MS },
  );
  const scene = normalizeEditorialScene(result.value);
  if (!scene) throw new Error("The scene planner returned no usable scene evidence.");
  return { scene, model: result.model };
}
