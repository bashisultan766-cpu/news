/**
 * Backwards-compatible facade over the capability catalogue.
 *
 * Legacy callers (namingDirector, status surfaces, older tests) keep the old
 * shape. The real registry lives in `src/server/intelligence/catalog.ts` and
 * discovers providers/models from configuration instead of assuming one model
 * per agent name.
 */

import { capabilityMatrix, resolveRole, type ModelRole as CatalogRole } from "@/server/intelligence/catalog";

export type ModelRole =
  | "principal"
  | "naming-creative"
  | "research"
  | "linguistic"
  | "critic"
  | "fast";

const LEGACY_ROLE: Record<ModelRole, CatalogRole> = {
  principal: "principal",
  "naming-creative": "creative",
  research: "research",
  linguistic: "linguistic",
  critic: "critic",
  fast: "fast",
};

export type ModelAssignment = {
  role: ModelRole;
  provider: string;
  model: string;
  overridden: boolean;
  degraded: boolean;
  available: boolean;
  note: string;
};

export function modelForRole(role: ModelRole): ModelAssignment {
  const assignment = resolveRole(LEGACY_ROLE[role]);
  return {
    role,
    provider: assignment.provider,
    model: assignment.model,
    overridden: assignment.overridden,
    degraded: assignment.degraded,
    available: assignment.available,
    note: assignment.note,
  };
}

export function modelAssignments(roles: readonly ModelRole[] = [
  "principal", "naming-creative", "research", "linguistic", "critic", "fast",
]): ModelAssignment[] {
  return roles.map((role) => modelForRole(role));
}

export function modelCapabilityReport(): {
  configuredTextModel: string;
  keyPoolSize: number;
  assignments: ModelAssignment[];
  disclaimer: string;
  catalog: ReturnType<typeof capabilityMatrix>;
} {
  const matrix = capabilityMatrix();
  const gemini = matrix.models.find((item) => item.provider === "gemini")!;
  return {
    configuredTextModel: gemini.id,
    keyPoolSize: Number(gemini.rateLimit.match(/^(\d+)/)?.[1] ?? 0),
    assignments: modelAssignments(),
    disclaimer: matrix.disclaimer,
    catalog: matrix,
  };
}
