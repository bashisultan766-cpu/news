import { describe, expect, it } from "vitest";
import { mapBounded, mapBoundedSettled } from "../parallel";

describe("mapBounded", () => {
  it("returns results in input order even when work finishes out of order", async () => {
    const started: number[] = [];
    let active = 0;
    let peak = 0;

    const result = await mapBounded([1, 2, 3, 4, 5], 2, async (item) => {
      started.push(item);
      active += 1;
      peak = Math.max(peak, active);
      await new Promise<void>((resolve) => setTimeout(resolve, item === 1 ? 25 : 2));
      active -= 1;
      return item * 10;
    });

    expect(result).toEqual([10, 20, 30, 40, 50]);
    expect(started.slice(0, 2)).toEqual([1, 2]);
    expect(peak).toBe(2);
  });

  it("clamps an invalid concurrency to a single worker", async () => {
    let active = 0;
    let peak = 0;
    const result = await mapBounded([1, 2, 3], 0, async (item) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise<void>((resolve) => setTimeout(resolve, 1));
      active -= 1;
      return item;
    });
    expect(result).toEqual([1, 2, 3]);
    expect(peak).toBe(1);
  });

  it("handles an empty input", async () => {
    expect(await mapBounded([], 2, async (item) => item)).toEqual([]);
  });
});

describe("mapBoundedSettled", () => {
  it("isolates rejections and keeps input order", async () => {
    const outcomes = await mapBoundedSettled([1, 2, 3, 4], 2, async (item) => {
      if (item === 2) throw new Error("bad item");
      await Promise.resolve();
      return item * 2;
    });

    expect(outcomes.map((outcome) => outcome.status)).toEqual([
      "fulfilled", "rejected", "fulfilled", "fulfilled",
    ]);
    expect(outcomes[0]).toMatchObject({ status: "fulfilled", value: 2 });
    expect(outcomes[1]).toMatchObject({ status: "rejected", index: 1 });
    expect(outcomes[3]).toMatchObject({ status: "fulfilled", value: 8 });
  });
});
