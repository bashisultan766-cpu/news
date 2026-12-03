/**
 * Creative Lead Agent — root decision layer of the unified brain.
 *
 * Reviews the locked L2 state (research dossier + Brand DNA) and the client
 * request, then publishes one bounded production consensus to the agent bus.
 * It deliberately makes no extra model call: decisions are derived from state
 * that is already locked, so the plan is deterministic and cheap. The existing
 * ECC harness remains the execution engine; this module is its decision head.
 */

import { LOGO_TECHNIQUES, type BrandDNA, type LogoTechniqueId } from "@/lib/brandingStudio/studioTypes";
import type { ResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import { APPROVAL_SCORE } from "./agents/creativeDirectorCritic";
import { collateralKinds, type CollateralKind } from "./agents/collateralArtDirector";
import { agentBus, type AgentBus } from "./agentBus";

export type ProductionPlan = {
  techniques: LogoTechniqueId[];
  collateral: CollateralKind[];
  qualityBar: number;
  maxPasses: number;
  consensus: string;
};

export function decideProductionPlan(input: {
  dna: BrandDNA;
  dossier: ResearchDossier;
  requestedCount: number;
  sessionId: string;
  bus?: AgentBus;
}): ProductionPlan {
  const count = Math.max(1, Math.min(10, Math.floor(input.requestedCount)));
  const techniques = LOGO_TECHNIQUES.slice(0, count).map((item) => item.id);
  const collateral = collateralKinds();
  const identity = input.dna.strategy.positioning || input.dossier.category || "the locked brand direction";
  const consensus = [
    `Produce ${count} distinct logo lanes and ${collateral.length} physical collateral pieces.`,
    `Strategy anchor: ${identity.slice(0, 220)}.`,
    `Every prompt must clear ${APPROVAL_SCORE}/10 with at most one fast bounded refinement pass; no rubber-stamping.`,
    "Preserve the client's exact industry, product category and geography in every lane.",
  ].join(" ");

  const bus = input.bus ?? agentBus;
  // Each run publishes one fresh consensus. Drain stale consensus/revision
  // messages from earlier runs in the same chat so the logo-craft inbox can
  // never overflow across repeated builds.
  bus.drain("logo-craft", input.sessionId);
  bus.send({
    sessionId: input.sessionId,
    from: "creative-lead",
    to: "logo-craft",
    kind: "consensus",
    payload: { techniques, collateral, qualityBar: APPROVAL_SCORE, maxPasses: 1, consensus },
  });

  return { techniques, collateral, qualityBar: APPROVAL_SCORE, maxPasses: 1, consensus };
}
