/**
 * FORENSIC DIAGNOSTIC ONLY (gated by RUN_LIVE_DIAG=1).
 *
 * Runs the real Gemini model configured in .env for the exact failing input
 * ("Shift Metric", sports equipment imported from China sold in Pakistan).
 * No Cloudflare image call is ever made — rendering is stubbed. Captures the
 * raw Gemini text and the exact validator outcome for each structured call.
 *
 * NEVER prints an API key or any .env secret.
 */
import { describe, it } from "vitest";
import { GoogleGenAI } from "@google/genai";
import { GeminiClient } from "../../geminiClient";
import type { GenerateArgs } from "../../gemini";
import { logoCraftLane } from "../agents/logoCraftDirector";
import { brandStrategist } from "../agents/brandStrategist";
import { identityArchitect } from "../agents/identityArchitect";
import type { BrandProfile } from "@/lib/brandingStudio/types";

const RUN = process.env.RUN_LIVE_DIAG === "1";

type Capture = {
  name: string;
  promptChars: number;
  schema: string;
  maxOutputTokens: unknown;
  raw: string;
  parsedOk: unknown;
};

function loadEnv(): void {
  try {
    (process as unknown as { loadEnvFile: (file: string) => void }).loadEnvFile(".env");
  } catch {
    // Next.js loads .env itself; standalone vitest needs the explicit load.
  }
}

describe.skipIf(!RUN)("live logo-craft-lane forensic diagnostic", () => {
  it("captures raw Gemini output and validator result for Shift Metric", async () => {
    loadEnv();
    const key = process.env.GEMINI_API_KEY;
    if (!key) throw new Error("GEMINI_API_KEY missing — cannot run live diagnostic");
    const model = process.env.GEMINI_TEXT_MODEL ?? "gemini-3.5-flash-lite";
    const ai = new GoogleGenAI({ apiKey: key });
    const captures: Capture[] = [];

    const generate = async (args: GenerateArgs): Promise<unknown> => {
      const config = (args.config ?? {}) as Record<string, unknown>;
      let response: unknown;
      try {
        response = await ai.models.generateContent({
          model: args.model,
          contents: args.contents as string,
          config: config as never,
        });
      } catch (error) {
        console.log("RAW SDK ERROR:", error instanceof Error ? error.message : String(error));
        console.log("SDK ERROR MODEL:", args.model);
        console.log("SDK ERROR CONFIG KEYS:", Object.keys(config).join(","));
        throw error;
      }
      const text = typeof (response as { text?: unknown }).text === "string"
        ? (response as { text: string }).text
        : JSON.stringify(response).slice(0, 4000);
      captures.push({
        name: String(config.responseSchema ? "structured" : "text"),
        promptChars: String(args.contents ?? "").length,
        schema: config.responseSchema ? JSON.stringify(config.responseSchema) : "(none)",
        maxOutputTokens: config.maxOutputTokens,
        raw: text.slice(0, 12000),
        parsedOk: null,
      });
      return response;
    };

    const client = new GeminiClient({ generate });
    const profile: BrandProfile = {
      name: "Shift Metric",
      industry: "sports equipment imported from China and sold in Pakistan",
      audience: "athletes and sports retailers in Pakistan",
      vibe: "Bold Tech",
      colors: "",
      products: "sports equipment imported from China",
      market: "Pakistan",
      description:
        "Shift Metric imports sports equipment from China and sells it in Pakistan. " +
        "Premium performance gear for athletes, gyms and sports teams across Pakistan.",
    };

    // Stage 1: real strategist + identity (exact upstream context for the lane).
    const strategist = await brandStrategist({ profile }, { client });
    const kit = await identityArchitect(
      { profile, dossier: strategist.dossier, strategy: strategist.strategy, style: "Bold Athletic / Sportswear" },
      { client },
    );
    if (!kit.dna) throw new Error("identity architect produced no DNA");

    // Stage 2: exact isolated lane that has been failing in production.
    let laneError: unknown = null;
    let laneOk = false;
    try {
      const result = await logoCraftLane(
        {
          dna: kit.dna,
          dossier: strategist.dossier,
          technique: "interlocking",
          brandName: profile.name,
        },
        { client },
      );
      laneOk = Boolean(result.concept?.conceptName);
    } catch (error) {
      laneError = error;
    }

    // Report — summaries only, no secrets, no full env.
    const structured = captures.filter((capture) => capture.schema !== "(none)");
    const last = structured[structured.length - 1];
    console.log("=== LIVE DIAGNOSTIC (Shift Metric) ===");
    console.log("model:", model);
    console.log("structured calls captured:", structured.length);
    console.log("last structured prompt chars:", last?.promptChars);
    console.log("last structured maxOutputTokens:", last?.maxOutputTokens);
    console.log("last structured schema:", last?.schema);
    console.log("last structured RAW GEMINI OUTPUT:\n", last?.raw);
    console.log("lane ok:", laneOk);
    console.log("lane error:", laneError instanceof Error ? laneError.message : laneError);
  }, 600_000);
});
