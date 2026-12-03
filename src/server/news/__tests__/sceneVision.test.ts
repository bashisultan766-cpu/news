import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generateVisionJson: vi.fn(),
  generateJson: vi.fn(),
}));

vi.mock("@/server/brandingStudio/gemini", () => ({
  generateVisionJson: mocks.generateVisionJson,
  generateJson: mocks.generateJson,
}));

import { describeEditorialScene, describeSceneFromContext } from "../sceneVision";

const reference = { bytes: new Uint8Array([1, 2, 3]), mime: "image/jpeg" as const, width: 800, height: 600 };

const SCENE_VALUE = {
  scene:
    "A tight eye-level portrait of one prominent person in a dark suit speaking at a podium on a striped stage, soft warm key light, blurred audience behind.",
  cameraFraming: "Medium close-up, eye level",
  setting: "Conference stage with striped backdrop",
  lighting: "Soft warm key light",
  subjects:
    "One prominent person, apparent age ~68, silver hair, square glasses, square face, full lips, fair skin, no facial hair, neutral expression, dark suit with light shirt; verified identity: named leader in article context",
  action: "Speaking",
  wardrobe: "Dark suit, light shirt, no logo visible",
  weather: "Not visible.",
  crowd: "Blurred audience",
  palette: ["grey", "navy", "warm white"],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.generateVisionJson.mockResolvedValue({ value: SCENE_VALUE, model: "gemini-text" });
  mocks.generateJson.mockResolvedValue({ value: SCENE_VALUE, model: "gemini-text" });
});

describe("PUBLIC FIGURE & IDENTITY PRESERVATION in vision_fallback scene extraction", () => {
  it("instructs verified identity capture + exact appearance while never inventing and stripping only third-party marks", async () => {
    await describeEditorialScene(
      reference,
      {
        storyHeadline: "Leader named in summit article speaks at podium",
        storySummary: "Verified reporting naming the leader.",
        sourceCaption: "The leader addresses the summit",
        surroundingContext: "The article names the speaker and their verified role.",
        role: "cover",
      },
    );

    const call = mocks.generateVisionJson.mock.calls[0]?.[0] as { contents: string; systemInstruction?: string };
    const prompt = call.contents;
    expect(prompt).toContain("FACIAL & IDENTITY PRESERVATION");
    const lower = prompt.toLowerCase();
    for (const attribute of ["apparent age", "ethnicity", "facial geometry", "bone structure", "skin tone", "hair", "facial hair", "glasses", "expression", "build"]) {
      expect(lower).toContain(attribute);
    }
    // verified public identity for recognizable public figures in editorial news context
    expect(lower).toContain("recognizable public figure");
    expect(lower).toContain("verified public identity");
    expect(lower).toContain("article context");
    // never guess / hallucinate identity
    expect(lower).toContain("never guess or hallucinate a name");
    // never render generic strangers
    expect(lower).toContain("generic");
    // personal identity is not a trademark; third-party marks still stripped
    expect(lower).toContain("personal identity is not a trademark");
    expect(lower).toContain("watermark");
    expect(lower).toContain("readable lettering");
    // article context is passed through to the vision model
    expect(prompt).toContain("SURROUNDING ARTICLE CONTEXT: The article names the speaker and their verified role.");
    expect(prompt).toContain("SOURCE CAPTION: The leader addresses the summit");
    // system instruction never guesses identities
    expect(call.systemInstruction?.toLowerCase()).toContain("never guess identities");
  });

  it("passes verified identity through to the scene output", async () => {
    const result = await describeEditorialScene(reference, {
      storyHeadline: "Summit",
      storySummary: "Verified summit reporting.",
      role: "cover",
    });
    expect(result.scene.subjects).toContain("apparent age ~68");
    expect(result.scene.scene).toContain("prominent person");
  });

  it("context-only planning preserves verified public figures named in facts without inventing any", async () => {
    await describeSceneFromContext({
      storyHeadline: "Leader speaks",
      storySummary: "The named leader addressed reporters.",
      surroundingContext: "Article context verifies the leader's name and team.",
      role: "inline",
      index: 1,
    });
    const call = mocks.generateJson.mock.calls[0]?.[0] as { contents: string };
    const prompt = call.contents;
    expect(prompt).toContain("FACIAL & IDENTITY PRESERVATION");
    expect(prompt.toLowerCase()).toContain("recognizable public figure");
    expect(prompt.toLowerCase()).toContain("verified public identity");
    expect(prompt.toLowerCase()).toContain("never invent an identity");
    expect(prompt.toLowerCase()).toContain("never invent a name");
  });
});
