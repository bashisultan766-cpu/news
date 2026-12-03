/**
 * Harness Intent Router — classifies every human message into a conversational
 * or production action. Unknown / low-confidence input always becomes a
 * Creative Director conversation, never an error.
 */

import type { ChatAction, ChatTurnInput } from "@/lib/brandingStudio/studioTypes";
import { ASPECT_RATIOS } from "@/lib/brandingStudio/types";
import { GeminiClient } from "../../geminiClient";
import { asRecord, arrSchema, boolSchema, numSchema, objSchema, str, strSchema } from "./agentUtils";

const ACTIONS: ChatAction[] = [
  "greeting", "general-chat", "brand-consultation", "brainstorm-names",
  "brand-discovery", "create-brand", "create-brands", "regenerate-logos",
  "regenerate-logo", "customize-logo", "customize-asset", "lock-logo", "social",
  "naming-new-round", "naming-direction", "reject-name", "confirm-name", "approve-logo-generation", "approve-master-logo", "approve-full-branding", "retry-stage", "auto",
];

const ROUTER_SCHEMA = objSchema("Structured chat intent", {
  action: strSchema("One of: greeting, general-chat, brand-consultation, brainstorm-names, brand-discovery, create-brand, create-brands, regenerate-logos, regenerate-logo, customize-logo, customize-asset, lock-logo, confirm-name, approve-logo-generation, approve-master-logo, approve-full-branding, retry-stage, social, auto"),
  brandNames: arrSchema("Exact brand names present in the message", strSchema("Brand name")),
  candidateIndex: numSchema("1-based index when the user selects a previously brainstormed name, otherwise 0"),
  brandId: strSchema("Target brand id when unambiguous, otherwise empty"),
  logoId: strSchema("Target logo id when unambiguous, otherwise empty"),
  ratios: arrSchema("Requested aspect ratios from 1:1, 4:5, 9:16, 16:9", strSchema("Ratio")),
  audience: strSchema("Campaign audience when stated"),
  facilities: strSchema("Campaign services/facilities when stated"),
  products: strSchema("Exact product categories stated by the client"),
  market: strSchema("Exact target country or market stated by the client"),
  needsLiveResearch: boolSchema("True when the brief needs fresh competitor or name-collision research"),
  confidence: strSchema("low|medium|high"),
  rationale: strSchema("One sentence explaining the classification"),
});

export type RoutedIntent = ChatTurnInput & {
  needsLiveResearch: boolean;
  candidateIndex: number;
  confidence: string;
  rationale: string;
};

export async function routeIntent(
  input: {
    message: string;
    history: { role: string; content: string }[];
    brandSummary: string;
    instructions: string;
    pendingNames?: string[];
  },
  deps: { client?: GeminiClient } = {},
): Promise<RoutedIntent> {
  const client = deps.client ?? new GeminiClient();
  const result = await client.json<unknown>({
    name: "intent-router",
    system: [
      "You classify a branding conversation turn. You are the router behind a warm Creative Director.",
      "Greetings, casual chat, questions, and anything ambiguous are 'general-chat' or 'brand-consultation' — never an error.",
      "Requests for brand names, naming ideas or 'I want to create a brand' are 'brainstorm-names'.",
      "A confirmed brand name plus a brief is 'create-brand'. Several explicit names are 'create-brands'.",
      "Selecting a previously suggested name ('go with #3', 'use Raw Painter') sets candidateIndex to that number.",
      "Never invent a brand name that was not supplied or suggested. Never invent ids. Return JSON only.",
    ].join(" "),
    schema: ROUTER_SCHEMA,
    prompt: [
      `USER MESSAGE: ${input.message.slice(0, 4000)}`,
      `RECENT HISTORY: ${JSON.stringify(input.history.slice(-8))}`,
      `ACTIVE BRAND CONTEXT: ${input.brandSummary || "No brand in memory."}`,
      `PENDING NAME CANDIDATES: ${JSON.stringify(input.pendingNames ?? [])}`,
      `CHAT TRAINING RULES: ${input.instructions || "None."}`,
      "Actions: greeting, general-chat, brand-consultation, brainstorm-names, brand-discovery, create-brand, create-brands, regenerate-logos, regenerate-logo, customize-logo, customize-asset, lock-logo, confirm-name, approve-logo-generation, approve-master-logo, approve-full-branding, retry-stage, social, auto.",
      "Extract ratios only when the user asks for social posts or explicitly names formats.",
      "If you are unsure, choose general-chat with low confidence. The Creative Director will answer naturally.",
    ].join("\n"),
    temperature: 0.1,
    parse: (raw) => (asRecord(raw) ? raw : null),
  });

  const row = asRecord(result.value)!;
  const action = (ACTIONS.includes(str(row.action, 40) as ChatAction)
    ? str(row.action, 40)
    : "general-chat") as ChatAction;
  const ratios = Array.isArray(row.ratios)
    ? row.ratios.filter((ratio): ratio is (typeof ASPECT_RATIOS)[number] =>
        typeof ratio === "string" && (ASPECT_RATIOS as readonly string[]).includes(ratio),
      ).slice(0, 4)
    : [];
  const brandNames = Array.isArray(row.brandNames)
    ? row.brandNames.map((name) => str(name, 60)).filter(Boolean).slice(0, 10)
    : [];
  const candidateIndex = Number(row.candidateIndex);
  const selected = Number.isFinite(candidateIndex) ? Math.max(0, Math.floor(candidateIndex)) : 0;

  return {
    message: input.message,
    action,
    ...(brandNames.length ? { brandNames } : {}),
    ...(str(row.brandId, 100) ? { brandId: str(row.brandId, 100) } : {}),
    ...(str(row.logoId, 100) ? { logoId: str(row.logoId, 100) } : {}),
    ...(ratios.length ? { ratios } : {}),
    ...(str(row.audience, 200) ? { audience: str(row.audience, 200) } : {}),
    ...(str(row.facilities, 400) ? { facilities: str(row.facilities, 400) } : {}),
    ...(str(row.products, 300) ? { products: str(row.products, 300) } : {}),
    ...(str(row.market, 120) ? { market: str(row.market, 120) } : {}),
    needsLiveResearch: row.needsLiveResearch === true,
    candidateIndex: selected,
    confidence: str(row.confidence, 20) || "low",
    rationale: str(row.rationale, 300),
  };
}
