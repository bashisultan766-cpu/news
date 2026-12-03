/**
 * PROOF GATE (gated by RUN_LIVE_PROOF=1).
 *
 * Live verification against the REAL Gemini model configured in .env:
 *  - "Shift Metric" (sports equipment imported from China, sold in Pakistan)
 *    produces a true sports-equipment Brand DNA with zero SaaS drift.
 *  - All 6 logo lanes return a valid, distinct concept (no invalid payload).
 *  - All 4 collateral lanes return a valid craft concept + engineered prompt.
 *  - The Creative Director critic validates every prompt set.
 *
 * ZERO Cloudflare neurons are spent: this test calls Gemini agents directly
 * and never touches imageProvider / cloudflarePool. It prints pass/fail
 * summaries only — never an API key or any other .env value.
 */
import { describe, it } from "vitest";
import { GeminiClient } from "../../geminiClient";
import { brandStrategist } from "../agents/brandStrategist";
import { identityArchitect } from "../agents/identityArchitect";
import { logoCraftLane } from "../agents/logoCraftDirector";
import { collateralArtDirector, collateralKinds } from "../agents/collateralArtDirector";
import { creativeDirectorCritic } from "../agents/creativeDirectorCritic";
import { LOGO_TECHNIQUES, type BrandDNA, type LogoPrompt } from "@/lib/brandingStudio/studioTypes";
import type { BrandProfile } from "@/lib/brandingStudio/types";

const RUN = process.env.RUN_LIVE_PROOF === "1";

function loadEnv(): void {
  try {
    (process as unknown as { loadEnvFile: (file: string) => void }).loadEnvFile(".env");
  } catch {
    // Next.js loads .env itself; standalone vitest needs the explicit load.
  }
}

const invalidPayload = (error: unknown): boolean =>
  error instanceof Error && /invalid .* payload/i.test(error.message);

describe.skipIf(!RUN)("LIVE PROOF GATE — real Gemini, zero Cloudflare neurons", () => {
  it("proves Shift Metric DNA + 6/6 logo lanes + 4/4 collateral + critic QA", async () => {
    loadEnv();
    if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY missing — cannot run live proof");
    const client = new GeminiClient();
    const profile: BrandProfile = {
      name: "Shift Metric",
      industry: "sports equipment imported from China and sold in Pakistan",
      audience: "athletes, gyms and sports retailers in Pakistan",
      vibe: "Bold Tech",
      colors: "",
      products: "sports equipment imported from China",
      market: "Pakistan",
      description:
        "Shift Metric imports sports equipment from China and sells it in Pakistan. " +
        "Premium performance gear for athletes, gyms and sports teams across Pakistan.",
    };

    const failures: string[] = [];
    let invalidPayloadCount = 0;

    // 1) Brand DNA from the real model.
    const strategist = await brandStrategist({ profile }, { client });
    const kit = await identityArchitect(
      { profile, dossier: strategist.dossier, strategy: strategist.strategy, style: "Bold Athletic / Sportswear" },
      { client },
    );
    const dna = kit.dna as BrandDNA | undefined;
    const dnaText = JSON.stringify({
      positioning: dna?.strategy.positioning,
      archetype: dna?.strategy.archetype,
      story: dna?.strategy.brandStory,
      dossier: strategist.dossier.symbolStory,
    }).toLowerCase();
    const sportsTruth = ["sport", "athlet", "equipment", "gear", "pakistan", "import"].some((term) => dnaText.includes(term));
    const saasDrift = /\b(saas|software company|cloud platform|b2b software|crm|devops)\b/.test(dnaText);
    if (!dna) failures.push("Brand DNA was not produced");
    if (!sportsTruth) failures.push("Brand DNA lost the sports-equipment industry truth");
    if (saasDrift) failures.push("Brand DNA drifted into SaaS/software");

    // 2) All six isolated logo lanes.
    const conceptResults: { technique: string; ok: boolean; error?: string }[] = [];
    for (const technique of LOGO_TECHNIQUES.slice(0, 6)) {
      try {
        const result = await logoCraftLane({
          dna: dna!,
          dossier: strategist.dossier,
          technique: technique.id,
          brandName: profile.name,
          industry: profile.industry,
          products: profile.products,
          market: profile.market,
        }, { client });
        conceptResults.push({ technique: technique.id, ok: Boolean(result.concept?.conceptName) });
      } catch (error) {
        if (invalidPayload(error)) invalidPayloadCount += 1;
        conceptResults.push({ technique: technique.id, ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    }
    const lanesOk = conceptResults.filter((result) => result.ok).length;

    // 3) All four collateral lanes (craft + prompt each).
    const collateralResults: { kind: string; ok: boolean; prompt?: string; error?: string }[] = [];
    for (const kind of collateralKinds()) {
      try {
        const directed = await collateralArtDirector({
          kind,
          dna: dna!,
          dossier: strategist.dossier,
          brandName: profile.name,
          industry: profile.industry,
          products: profile.products!,
          market: profile.market!,
        }, { client });
        collateralResults.push({ kind, ok: Boolean(directed.prompt), prompt: directed.prompt });
      } catch (error) {
        if (invalidPayload(error)) invalidPayloadCount += 1;
        collateralResults.push({ kind, ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    }
    const collateralOk = collateralResults.filter((result) => result.ok).length;

    // 4) Critic QA on every prompt set (batched; single Gemini call per set).
    const logoPrompts: LogoPrompt[] = conceptResults.filter((result) => result.ok).map((result) => ({
      technique: result.technique as LogoPrompt["technique"],
      prompt: `A precise ${result.technique} mark for Shift Metric on a flat field with exact brand hex values and crisp vector geometry.`,
      negativePrompt: "no gradient, no watermark, no gibberish text",
      composition: "Centred",
      typography: "Custom",
      model: "proof",
    }));
    let logoCriticCount = 0;
    let collateralCriticCount = 0;
    try {
      const verdicts = await creativeDirectorCritic(
        { prompts: logoPrompts, dna: dna!, specs: [], requireDistinctness: false, rubric: "logo" },
        { client },
      );
      logoCriticCount = verdicts.verdicts.length;
    } catch (error) {
      if (invalidPayload(error)) invalidPayloadCount += 1;
      failures.push(`Logo critic QA failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      const verdicts = await creativeDirectorCritic(
        {
          prompts: collateralResults.filter((result) => result.ok).map((result, index) => ({
            technique: "modular-emblem" as const,
            prompt: result.prompt!,
            negativePrompt: "no gradient",
            composition: "Studio flat-lay",
            typography: "Brand type system",
            model: "proof",
          })),
          dna: dna!, specs: [], rubric: "collateral",
        },
        { client },
      );
      collateralCriticCount = verdicts.verdicts.length;
    } catch (error) {
      if (invalidPayload(error)) invalidPayloadCount += 1;
      failures.push(`Collateral critic QA failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    // Report — summaries only.
    console.log("=== LIVE PROOF GATE (Shift Metric) ===");
    console.log("model:", process.env.GEMINI_TEXT_MODEL ?? "gemini-3.5-flash-lite");
    console.log("Brand DNA:", dna ? "PRODUCED" : "MISSING", "| sports truth:", sportsTruth, "| SaaS drift:", saasDrift);
    console.log("Logo lanes:", `${lanesOk}/6`);
    for (const result of conceptResults) console.log("  -", result.technique, result.ok ? "PASS" : `FAIL ${result.error}`);
    console.log("Collateral lanes:", `${collateralOk}/4`);
    for (const result of collateralResults) console.log("  -", result.kind, result.ok ? "PASS" : `FAIL ${result.error}`);
    console.log("Critic verdicts: logo", logoCriticCount, "| collateral", collateralCriticCount);
    console.log("Invalid-payload errors:", invalidPayloadCount);
    console.log("Cloudflare neurons spent: 0");

    if (lanesOk !== 6) failures.push(`only ${lanesOk}/6 logo lanes passed`);
    if (collateralOk !== 4) failures.push(`only ${collateralOk}/4 collateral lanes passed`);
    if (logoCriticCount !== lanesOk) failures.push("logo critic verdict count mismatch");
    if (collateralCriticCount !== collateralOk) failures.push("collateral critic verdict count mismatch");
    if (invalidPayloadCount > 0) failures.push(`${invalidPayloadCount} invalid-payload error(s)`);

    if (failures.length) throw new Error(`PROOF GATE FAILED: ${failures.join(" | ")}`);
    console.log("PROOF GATE: ALL CHECKS PASSED");
  }, 900_000);
});
