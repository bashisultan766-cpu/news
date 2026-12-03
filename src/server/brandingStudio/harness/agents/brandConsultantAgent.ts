/**
 * Brand Consultant — answers conversational turns from the locked Brand DNA,
 * chat history and skills. Replaces the canned conversational reply.
 */

import type { ReferenceImage } from "@/lib/brandingStudio/studioTypes";
import { GeminiClient } from "../../geminiClient";
import { loadSkills, type SkillId } from "../skillRegistry";
import { arrSchema, asRecord, objSchema, str, strSchema } from "./agentUtils";

const SKILLS: SkillId[] = ["brand-strategy", "brand-color", "typography-voice", "modern-2026"];

const CONSULTANT_SCHEMA = objSchema("Grounded brand consultation", {
  answer: strSchema("A specific answer grounded in the supplied Brand DNA and history"),
  suggestions: arrSchema("2-4 concrete next actions", strSchema("Next action")),
  groundedIn: strSchema("Which exact DNA field or history item the answer used"),
});

const CHAT_SCHEMA = objSchema("Creative Director conversation", {
  answer: strSchema("A warm, concise, natural reply of 1-4 sentences"),
  suggestions: arrSchema("0-3 short next-step phrases", strSchema("Suggestion")),
});

const NAMES_SCHEMA = objSchema("Requested brand names", {
  names: arrSchema("Exactly the requested number of distinct, agency-grade brand names with one-line positioning", objSchema("Name idea", {
    name: strSchema("One short coined, ownable brand name (5-9 letters), not an English word pair"),
    positioning: strSchema("One concise line of positioning"),
    archetype: strSchema("One of: Modern Tech, Cultural Resonance, Abstract Global, Compound Invented, Minimalist Luxury"),
  })),
  reply: strSchema("A short friendly introduction inviting the user to pick a number"),
});

const TITLE_SCHEMA = objSchema("Short chat title", {
  title: strSchema("Two to five words, title case, no quotes"),
});

/** Analyse a real client-supplied image before answering or building visuals. */
async function referenceDirection(
  referenceImage: ReferenceImage | undefined,
  client: GeminiClient,
): Promise<string> {
  if (!referenceImage) return "";
  try {
    const result = await client.visionJson<{ styleDirection: string }>({
      name: "visual-reference",
      system:
        "You are a senior brand art director. Read the supplied client reference image and describe its usable visual grammar.",
      prompt:
        "Describe the palette, typography, materials, composition and mood in 2-3 concrete sentences. Never invent elements that are not visible.",
      image: referenceImage,
      parse: (raw) => {
        const direction = str(asRecord(raw)?.styleDirection, 1200);
        return direction ? { styleDirection: direction } : null;
      },
    });
    return `VISUAL REFERENCE DIRECTION (client-supplied): ${result.value.styleDirection}`;
  } catch {
    return "VISUAL REFERENCE: a client-supplied image is attached; honour its visual direction.";
  }
}

export async function brandConsultant(
  input: {
    message: string;
    brandSummary: string;
    history: { role: string; content: string }[];
    instructions: string;
    lessons?: string;
    referenceImage?: ReferenceImage;
  },
  deps: { client?: GeminiClient } = {},
): Promise<{ answer: string; suggestions: string[]; groundedIn: string; model: string }> {
  const client = deps.client ?? new GeminiClient();
  const base = await loadSkills(SKILLS);
  const skills = [base, input.lessons].filter(Boolean).join("\n");
  const visual = await referenceDirection(input.referenceImage, client);
  const result = await client.json<unknown>({
    name: "brand-consultation",
    system: [
      "You are a senior brand consultant embedded in a branding harness.",
      "Answer only from the supplied Brand DNA, chat history and skills.",
      "If the information is not present, say so plainly and propose a harness action that would produce it.",
      "Never invent a claim, a colour or a competitor fact. Return JSON only.",
    ].join(" "),
    schema: CONSULTANT_SCHEMA,
    prompt: [
      skills,
      `USER QUESTION: ${input.message.slice(0, 4000)}`,
      `LOCKED BRAND DNA: ${input.brandSummary || "No brand has been built in this chat yet."}`,
      `RECENT HISTORY: ${JSON.stringify(input.history.slice(-10))}`,
      `CHAT TRAINING RULES: ${input.instructions || "None."}`,
      ...(visual ? [visual] : []),
      "Be concise, specific and useful. Tie every claim to a supplied field.",
    ].join("\n"),
    temperature: 0.4,
    parse: (raw) => {
      const row = asRecord(raw);
      const answer = str(row?.answer, 2000);
      return answer ? row : null;
    },
  });
  const row = asRecord(result.value)!;
  return {
    answer: str(row.answer, 2000),
    suggestions: Array.isArray(row.suggestions)
      ? row.suggestions.map((item) => str(item, 200)).filter(Boolean).slice(0, 4)
      : [],
    groundedIn: str(row.groundedIn, 400),
    model: result.model,
  };
}

/** Warm, natural Creative Director reply for greetings and open-ended chat. */
export async function creativeDirectorChat(
  input: {
    message: string;
    brandSummary: string;
    history: { role: string; content: string }[];
    instructions: string;
    referenceImage?: ReferenceImage;
  },
  deps: { client?: GeminiClient } = {},
): Promise<{ answer: string; suggestions: string[] }> {
  const client = deps.client ?? new GeminiClient();
  const visual = await referenceDirection(input.referenceImage, client);
  const result = await client.json<unknown>({
    name: "creative-director-chat",
    system: [
      "You are the Creative Director of a premium branding studio, chatting with a client.",
      "Be warm, confident, concise and human. Never mention agents, models, harnesses, pipelines, quotas or internal systems.",
      "Never produce an error. If the client has not named a brand, invite them to share one or their industry.",
      "Keep replies to 1-4 sentences. Return JSON only.",
    ].join(" "),
    schema: CHAT_SCHEMA,
    prompt: [
      `CLIENT MESSAGE: ${input.message.slice(0, 4000)}`,
      `BRAND IN MEMORY: ${input.brandSummary || "None yet."}`,
      `RECENT HISTORY: ${JSON.stringify(input.history.slice(-8))}`,
      `CLIENT PREFERENCES: ${input.instructions || "None."}`,
      ...(visual ? [visual] : []),
    ].join("\n"),
    temperature: 0.6,
    parse: (raw) => {
      const row = asRecord(raw);
      return str(row?.answer, 1600) ? row : null;
    },
  });
  const row = asRecord(result.value)!;
  return {
    answer: str(row.answer, 1600),
    suggestions: Array.isArray(row.suggestions)
      ? row.suggestions.map((item) => str(item, 120)).filter(Boolean).slice(0, 3)
      : [],
  };
}

/**
 * @deprecated Backwards-compatible wrapper. The old generic prompt (which used
 * Koraq/Zorvex/Veltro as examples) has been deleted; all naming now goes through
 * the research-led Naming Director.
 */
export async function brainstormBrandNames(
  input: {
    message: string;
    history: { role: string; content: string }[];
    instructions: string;
    count?: number;
  },
  deps: { client?: GeminiClient } = {},
): Promise<{ names: { name: string; positioning: string; archetype?: string }[]; reply: string }> {
  const { runNamingDirector } = await import("./namingDirector");
  const result = await runNamingDirector(
    { message: input.message, history: input.history, instructions: input.instructions, target: input.count ?? 10 },
    { ...(deps.client ? { client: deps.client } : {}), acceptAssumptions: true },
  );
  return {
    names: result.candidates.map((candidate) => ({
      name: candidate.name,
      positioning: candidate.positioning,
      ...(candidate.territory ? { archetype: candidate.territory } : {}),
    })),
    reply: "Screened, research-led naming candidates are ready for review.",
  };
}

/** ChatGPT-style automatic title from the first meaningful message. */
export async function generateChatTitle(
  input: { message: string; brandName?: string; history: { role: string; content: string }[] },
  deps: { client?: GeminiClient } = {},
): Promise<string> {
  const client = deps.client ?? new GeminiClient();
  try {
    const result = await client.json<unknown>({
      name: "chat-title",
      system: "Write a concise 2-5 word chat title in title case. No quotes, no punctuation at the end. Client-facing only.",
      schema: TITLE_SCHEMA,
      prompt: [
        `FIRST MESSAGE: ${input.message.slice(0, 800)}`,
        `BRAND NAME: ${input.brandName || "none"}`,
        `HISTORY: ${JSON.stringify(input.history.slice(-4))}`,
      ].join("\n"),
      temperature: 0.2,
      parse: (raw) => (str(asRecord(raw)?.title, 60).length >= 2 ? asRecord(raw) : null),
    });
    return str(asRecord(result.value)?.title, 60).replace(/["'`]/g, "").trim() || "New Brand Chat";
  } catch {
    const words = (input.brandName || input.message).replace(/[^a-zA-Z0-9\s]/g, " ").trim().split(/\s+/).slice(0, 4);
    return (words.join(" ") || "New Brand Chat").replace(/\b\w/g, (letter) => letter.toUpperCase());
  }
}
