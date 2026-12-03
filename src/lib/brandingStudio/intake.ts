/** Pure Step 1 verdict → override action mapping (testable without React). */

export type VerdictSignal = "clear" | "taken" | "unverified" | "available" | "needs-verification";

export type OverrideAction = {
  label: string;
  tone: "green" | "red" | "amber";
  /** Every verdict must yield an action — the user is never blocked. */
  unlocksNextStep: true;
};

export function overrideAction(verdict: VerdictSignal): OverrideAction {
  if (verdict === "clear" || verdict === "available") {
    return { label: "Lock & Build Full Brand →", tone: "green", unlocksNextStep: true };
  }
  if (verdict === "taken") {
    return { label: "Use This Name Anyway →", tone: "red", unlocksNextStep: true };
  }
  return { label: "Proceed With Unverified Name →", tone: "amber", unlocksNextStep: true };
}
