import { beforeEach, describe, expect, it, vi } from "vitest";
import { COLUMNISTS } from "@/lib/news/catalog";
import type { NewsChatSession, NewsStory } from "@/lib/news/types";

const mocks = vi.hoisted(() => ({
  scrapeNews: vi.fn(),
  json: vi.fn(),
  mutateNewsChat: vi.fn(),
}));

vi.mock("../researchClient", () => ({ scrapeNews: mocks.scrapeNews }));
vi.mock("@/server/brandingStudio/geminiClient", () => ({
  geminiClient: { json: mocks.json },
}));
vi.mock("../store", () => ({
  newNewsMessageId: () => "msg_newsrevamp0001",
  mutateNewsChat: mocks.mutateNewsChat,
}));

import { revampNewsStory } from "../revamp";

const story: NewsStory = {
  id: "story_21c1cab1c74aaa",
  rank: 1,
  headline: "College Degree Programs Expand Inside State Correctional Facilities",
  summary: "State education officials announced expanded accredited courses for incarcerated students across multiple campuses.",
  newspaper: "global",
  category: "inmate-education",
  region: "us-en",
  sourceName: "NBC News",
  sourceUrl: "https://www.nbcnews.com/news/inmate-education-expansion",
  imageUrl: "https://media.nbcnews.com/classroom.jpg",
  verification: {
    verified: true,
    sourceCount: 2,
    badge: "NBC News + 1 more",
    confidence: 1,
    sources: [{ name: "NBC News", domain: "nbcnews.com", url: "https://www.nbcnews.com/news/inmate-education-expansion" }],
  },
};

const chat: NewsChatSession = {
  id: "news_11111111-1111-1111-1111-111111111111",
  title: "Test session",
  newspaper: "global",
  messages: [],
  runs: [],
  latestStories: [story],
  revamps: [],
  category: "inmate-education",
  region: "us-en",
  createdAt: "2026-12-03T00:00:00.000Z",
  updatedAt: "2026-12-03T00:00:00.000Z",
};

const p1 =
  "State officials confirmed this week that expanded Pell Grant partnerships will bring accredited college degree tracks to twelve additional facilities beginning next semester, according to NBC News.";
const p2 =
  "Program directors emphasized that graduates leave with transferable credits, vocational certifications, and structured reentry support that measurably lowers recidivism rates across participating communities.";
const p3 =
  "Faculty members noted strong enrollment demand among residents eager to pursue business, communications, and skilled trade pathways while staying connected with their families.";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.scrapeNews.mockResolvedValue({
    url: story.sourceUrl,
    title: story.headline,
    siteName: "NBC News",
    byline: "NBC Staff",
    excerpt: story.summary,
    coverImage: {
      url: "https://media.nbcnews.com/classroom.jpg",
      alt: "Classroom desks",
      caption: "Students inside a college workshop",
      context: "",
      paragraphIndex: 0,
      role: "cover",
    },
    imageCredit: "Getty Images / NBC News",
    images: [],
    sections: [{ heading: "", paragraphs: [p1, p2, p3] }],
    paragraphs: [
      { index: 0, text: p1 },
      { index: 1, text: p2 },
      { index: 2, text: p3 },
    ],
    text: `${p1}\n\n${p2}\n\n${p3}`,
    wordCount: 110,
    extraction: "scrapling-http",
  });
  mocks.mutateNewsChat.mockResolvedValue(undefined);
});

describe("text-only columnist revamp pipeline", () => {
  it("produces Revamp output with approved columnist, heading, subHeading, description, and imageSource (no image gen)", async () => {
    mocks.json.mockResolvedValue({
      value: {
        columnistName: "Andre Williams",
        heading: "Accredited College Degrees Expand Across Twelve Correctional Facilities",
        subHeading: "New Pell Grant partnerships open degree and trade pathways for U.S. inmates.",
        paragraphs: [p1, p2, p3],
      },
      model: "gemini-3.5-flash-lite",
    });

    const article = await revampNewsStory({ chat, story });

    expect(article.columnistName).toBe("Andre Williams");
    expect(article.columnistBeat).toBe("Inmate Columnist");
    expect(article.heading).toContain("Accredited College Degrees");
    expect(article.subHeading).toContain("Pell Grant");
    expect(article.paragraphs).toHaveLength(3);
    expect(article.imageSource).toEqual({
      url: "https://media.nbcnews.com/classroom.jpg",
      credit: "Getty Images / NBC News",
      caption: "Students inside a college workshop",
      pageUrl: story.sourceUrl,
    });
    expect(article.language).toBe("en");
  });

  it("rejects any unapproved columnist name returned by the model and enforces the 15-columnist roster", async () => {
    mocks.json.mockResolvedValue({
      value: {
        columnistName: "Fake Name Not On List",
        heading: "Music Stars Join Community Literacy Benefit Concert",
        subHeading: "Artists raise scholarship funds for reentry programs.",
        paragraphs: [p1, p2, p3],
      },
      model: "gemini-3.5-flash-lite",
    });

    const musicStory: NewsStory = { ...story, category: "music", headline: "Music Stars Host Benefit" };
    const article = await revampNewsStory({ chat, story: musicStory });

    expect(COLUMNISTS.some((c) => c.name === article.columnistName)).toBe(true);
    expect(article.columnistName).toBe("Jordan Blake, Music Editor");
  });

  it("forces Spanish language metadata and instructions for Spanish Newspaper revamps", async () => {
    mocks.json.mockResolvedValue({
      value: {
        columnistName: "Andre Williams",
        heading: "Programas universitarios se expanden en centros penitenciarios de EE. UU.",
        subHeading: "Nuevas becas educativas fortalecen la preparación y reinserción familiar.",
        paragraphs: [
          "Las autoridades educativas anunciaron esta semana la expansión de cursos universitarios acreditados para residentes en doce instalaciones estatales, según reportó NBC News.",
          "Los directores del programa destacaron que los participantes obtienen créditos transferibles y capacitación laboral que fortalecen su regreso positivo a la comunidad.",
          "Familias y docentes celebraron el alcance de esta iniciativa que ofrece herramientas prácticas de crecimiento personal y estudio continuo.",
        ],
      },
      model: "gemini-3.5-flash-lite",
    });

    const spanishChat: NewsChatSession = { ...chat, newspaper: "spanish", region: "es-us" };
    const spanishStory: NewsStory = { ...story, newspaper: "spanish", region: "es-us" };
    const article = await revampNewsStory({ chat: spanishChat, story: spanishStory, newspaper: "spanish" });

    expect(article.newspaper).toBe("spanish");
    expect(article.language).toBe("es");
    const callArgs = mocks.json.mock.calls[0]?.[0] as { prompt: string };
    expect(callArgs.prompt).toContain("SPANISH NEWSPAPER");
  });

  it("automatically translates English leaks into 100% Spanish for Spanish Newspaper revamps", async () => {
    const spanishHeading = "Programas universitarios se expanden en centros penitenciarios de Estados Unidos";
    const spanishSub = "Nuevas becas educativas fortalecen la preparación y la unidad familiar.";
    const spanishParagraphs = [
      "Las autoridades educativas anunciaron esta semana la expansión de cursos universitarios acreditados para residentes en doce instalaciones estatales, según reportó NBC News.",
      "Los directores del programa destacaron que los participantes obtienen créditos transferibles y capacitación laboral que fortalecen su regreso positivo a la comunidad.",
      "Familias y docentes celebraron el alcance de esta iniciativa que ofrece herramientas prácticas de crecimiento personal y estudio continuo en todo el país.",
    ];

    mocks.json
      .mockResolvedValueOnce({
        value: {
          columnistName: "Andre Williams",
          heading: "College Degree Programs Expand Inside State Correctional Facilities",
          subHeading: "New Pell Grant partnerships open pathways across twelve campuses.",
          paragraphs: [p1, p2, p3],
        },
        model: "gemini-3.5-flash-lite",
      })
      .mockResolvedValueOnce({
        value: {
          columnistName: "Andre Williams",
          heading: spanishHeading,
          subHeading: spanishSub,
          paragraphs: spanishParagraphs,
        },
        model: "gemini-3.5-flash-lite",
      });

    const spanishChat: NewsChatSession = { ...chat, newspaper: "spanish", region: "es-us" };
    const spanishStory: NewsStory = { ...story, newspaper: "spanish", region: "es-us" };
    const article = await revampNewsStory({
      chat: spanishChat,
      story: spanishStory,
      newspaper: "spanish",
      deps: { allowCloudflareFallback: false },
    });

    expect(mocks.json).toHaveBeenCalledTimes(2);
    expect(article.language).toBe("es");
    expect(article.heading).toBe(spanishHeading);
    expect(article.description).toContain("Las autoridades educativas");
  });

  it("fails cleanly when cancelled before completion", async () => {
    const controller = new AbortController();
    mocks.scrapeNews.mockImplementation(async () => {
      controller.abort();
      throw new Error("aborted");
    });

    await expect(revampNewsStory({ chat, story, signal: controller.signal })).rejects.toMatchObject({
      kind: "timeout",
    });
    expect(mocks.mutateNewsChat).not.toHaveBeenCalled();
  });
});
