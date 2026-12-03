import { describe, expect, it } from "vitest";
import { overrideAction } from "../intake";

describe("Step 1 never blocks progression", () => {
  it("gives every verdict an unlock action", () => {
    expect(overrideAction("clear").label).toBe("Lock & Build Full Brand →");
    expect(overrideAction("taken").label).toBe("Use This Name Anyway →");
    expect(overrideAction("unverified").label).toBe("Proceed With Unverified Name →");
    for (const verdict of ["clear", "taken", "unverified"] as const) {
      expect(overrideAction(verdict).unlocksNextStep).toBe(true);
    }
  });
});
