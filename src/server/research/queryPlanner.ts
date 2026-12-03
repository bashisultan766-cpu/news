/**
 * Topic-preserving research query planner.
 *
 * Every generated query keeps the original business, product category and
 * geographic market. The old gap expansion produced generic strings such as
 * "market segments evidence Pakistan market segments" — that is no longer
 * possible: `validateQuery` rejects a query that drops the subject or market.
 */

export type TopicContext = {
  brief: string;
  industry: string;
  market: string;
  label: string;
  subjects: string[];
  categories: string[];
  customers: string[];
  dimensions: Record<string, string>;
  authorityQueries: string[];
};

type TopicProfile = {
  label: string;
  match: RegExp;
  subjects: string[];
  categories: string[];
  customers: string[];
  dimensions: Record<string, string>;
  authorityQueries: string[];
};

const PROFILES: TopicProfile[] = [
  {
    label: "pet-birds",
    match: /\b(bird|birds|avian|parrot|ornamental bird|pet bird|aviculture|captive.bred)\b/i,
    subjects: ["pet birds", "ornamental birds", "captive-bred birds"],
    categories: ["pet bird retail", "bird breeding", "bird accessories and feed"],
    customers: ["bird keepers", "aviculturists", "pet owners"],
    dimensions: {
      "industry overview": "pet bird industry overview",
      "market segments": "pet bird market segments",
      "official trade data": "captive-bred bird trade data",
      "industry trends": "pet bird market trends",
      "regional opportunities": "pet bird retail by city",
      "business models": "pet bird retail business models",
      "customer segments": "ornamental bird customer segments",
      "competitor landscape": "pet bird shops and breeders",
      distribution: "pet bird supply chain",
      "cold chain": "live bird transport conditions",
      packaging: "bird feed and accessory packaging",
      "food safety": "bird health and quarantine rules",
      "market gaps": "pet bird market gaps",
      "commercial risks": "pet bird business risks",
      regulation: "captive-bred bird permits and wildlife rules",
      "languages and culture": "bird keeping culture and local language",
    },
    authorityQueries: [
      "Pakistan wildlife department captive-bred bird permits",
      "CITES Pakistan bird trade authority",
      "Pakistan livestock department poultry birds regulation",
      "Pakistan animal welfare birds import rules",
    ],
  },
  {
    label: "fish-seafood",
    match: /\b(fish|seafood|fisheries|aquaculture|marine|fishing)\b/i,
    subjects: ["fish and seafood", "aquaculture fish", "marine fisheries"],
    categories: ["fresh fish retail", "frozen seafood", "seafood processing"],
    customers: ["urban households", "food service buyers"],
    dimensions: {
      "industry overview": "fisheries industry overview",
      "market segments": "seafood market segments",
      "official trade data": "fisheries statistics exports",
      "industry trends": "seafood market trends",
      "regional opportunities": "fisheries coastal cities",
      "business models": "fish retail business models",
      "customer segments": "seafood customer segments",
      "competitor landscape": "seafood suppliers brands",
      distribution: "fish distribution wholesale",
      "cold chain": "fish cold chain",
      packaging: "seafood packaging",
      "food safety": "seafood food safety",
      "market gaps": "seafood market gaps",
      "commercial risks": "fish business risks",
      regulation: "fisheries regulations licences",
      "languages and culture": "seafood local language culture",
    },
    authorityQueries: [
      "Pakistan Marine Fisheries Department statistics",
      "Pakistan aquaculture authority fish farming",
      "FAO Pakistan fisheries aquaculture",
    ],
  },
  {
    label: "sportswear",
    match: /\b(sport|sportswear|athletic|activewear|fitness|apparel)\b/i,
    subjects: ["sportswear", "performance apparel", "activewear"],
    categories: ["training apparel", "footwear", "technical fabric"],
    customers: ["athletes", "fitness customers"],
    dimensions: {
      "industry overview": "sportswear industry overview",
      "market segments": "sportswear market segments",
      "official trade data": "apparel export statistics",
      "industry trends": "sportswear trends",
      "regional opportunities": "sportswear retail cities",
      "business models": "sportswear business models",
      "customer segments": "sportswear customer segments",
      "competitor landscape": "sportswear brands competitors",
      distribution: "apparel distribution",
      "cold chain": "apparel logistics",
      packaging: "apparel packaging",
      "food safety": "textile safety standards",
      "market gaps": "sportswear market gaps",
      "commercial risks": "apparel business risks",
      regulation: "textile labelling rules",
      "languages and culture": "sportswear local language",
    },
    authorityQueries: ["sportswear market report", "apparel textile standards authority", "sportswear competitor brands"],
  },
  {
    label: "bridal-couture",
    match: /\b(bridal|couture|wedding dress|haute couture)\b/i,
    subjects: ["bridal couture", "wedding dresses", "luxury bridal"],
    categories: ["bespoke bridal", "ready-to-wear couture", "eveningwear"],
    customers: ["bridal clients", "luxury shoppers"],
    dimensions: {
      "industry overview": "bridal couture industry overview",
      "market segments": "bridal market segments",
      "official trade data": "textile apparel trade data",
      "industry trends": "bridal fashion trends",
      "regional opportunities": "bridal boutique districts",
      "business models": "bridal atelier business models",
      "customer segments": "bridal customer segments",
      "competitor landscape": "bridal designers competitors",
      distribution: "couture atelier appointments",
      "cold chain": "textile storage",
      packaging: "bridal garment packaging",
      "food safety": "textile safety",
      "market gaps": "bridal market gaps",
      "commercial risks": "luxury boutique risks",
      regulation: "import duties bridal wear",
      "languages and culture": "bridial cultural expectations language",
    },
    authorityQueries: ["luxury bridal market report", "bridal couture competitors Middle East", "wedding apparel import rules"],
  },
  {
    label: "ai-saas",
    match: /\b(saas|software|ai app|platform|cloud software)\b/i,
    subjects: ["AI SaaS", "software platform", "AI workflow software"],
    categories: ["B2B SaaS", "developer tools", "AI applications"],
    customers: ["business teams", "technical buyers"],
    dimensions: {
      "industry overview": "AI SaaS industry overview",
      "market segments": "SaaS market segments",
      "official trade data": "software industry statistics",
      "industry trends": "AI SaaS trends",
      "regional opportunities": "SaaS markets by region",
      "business models": "SaaS business models",
      "customer segments": "SaaS customer segments",
      "competitor landscape": "AI SaaS competitors",
      distribution: "software distribution channels",
      "cold chain": "data centre infrastructure",
      packaging: "software packaging plans",
      "food safety": "data safety standards",
      "market gaps": "AI SaaS market gaps",
      "commercial risks": "SaaS business risks",
      regulation: "software data regulation",
      "languages and culture": "software localisation language",
    },
    authorityQueries: ["AI SaaS market report", "software regulation GDPR", "AI platform competitors"],
  },
  {
    label: "bottled-water",
    match: /\b(water|bottled|mineral water|hydration)\b/i,
    subjects: ["bottled drinking water", "packaged water", "hydrating beverages"],
    categories: ["purified drinking water", "natural mineral water", "spring water"],
    customers: ["households", "on-the-go consumers"],
    dimensions: {
      "industry overview": "bottled water industry overview",
      "market segments": "bottled water market segments",
      "official trade data": "water industry statistics",
      "industry trends": "bottled water trends",
      "regional opportunities": "bottled water retail cities",
      "business models": "bottled water business models",
      "customer segments": "water customer segments",
      "competitor landscape": "bottled water brands",
      distribution: "water distribution retail",
      "cold chain": "beverage logistics",
      packaging: "bottled water packaging",
      "food safety": "drinking water quality standards",
      "market gaps": "water market gaps",
      "commercial risks": "water business risks",
      regulation: "bottled water labelling regulation",
      "languages and culture": "water brand language culture",
    },
    authorityQueries: ["WHO bottled drinking water standards", "Pakistan bottled water regulation", "FAO water statistics"],
  },
];

const GENERIC: TopicProfile = {
  label: "general",
  match: /.*/,
  subjects: [],
  categories: [],
  customers: [],
  dimensions: {},
  authorityQueries: [],
};

function extractMarket(text: string): string {
  const countries = [
    "Pakistan", "Qatar", "United Arab Emirates", "Dubai", "Saudi Arabia", "India", "Bangladesh",
    "London", "Europe", "Tokyo", "Japan", "United States", "Canada", "Australia", "Asia",
  ];
  return countries.find((country) => new RegExp(`\\b${country.replace(/ /g, "\\s+")}\\b`, "i").test(text)) ?? "";
}

export function buildTopicContext(brief: string, industry = "", market = ""): TopicContext {
  const combined = `${brief} ${industry} ${market}`;
  const profile = PROFILES.find((item) => item.match.test(combined)) ?? GENERIC;
  const resolvedMarket = market || extractMarket(combined);
  const subject = profile.subjects[0] ?? (industry.trim() || brief.trim().slice(0, 60));
  return {
    brief, industry: industry || profile.label, market: resolvedMarket, label: profile.label,
    subjects: profile.subjects.length ? profile.subjects : [subject],
    categories: profile.categories,
    customers: profile.customers,
    dimensions: profile.dimensions,
    authorityQueries: profile.authorityQueries.map((query) => query.replace(/Pakistan/gi, resolvedMarket || "Pakistan")),
  };
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

/** Reject any query that has dropped the project subject or stated market. */
export function validateQuery(query: string, context: TopicContext): { valid: boolean; reason: string } {
  const text = normalize(query);
  if (text.length < 8) return { valid: false, reason: "Query is too short to carry project context." };
  const subjectHit = context.subjects.some((subject) => {
    const tokens = normalize(subject).split(" ").filter((token) => token.length > 2);
    return tokens.some((token) => text.includes(token));
  }) || (context.subjects.length === 0 && text.length > 3);
  if (!subjectHit) return { valid: false, reason: `Query dropped the business subject (${context.subjects.join(", ")}).` };
  if (context.market && !text.includes(normalize(context.market))) {
    return { valid: false, reason: `Query dropped the stated market (${context.market}).` };
  }
  return { valid: true, reason: "Topic and market preserved." };
}

function assemble(subject: string, subtopic: string, market: string): string {
  return `${subject} ${subtopic}${market ? ` ${market}` : ""}`.replace(/\s+/g, " ").trim();
}

/** Seed queries always keep subject + subtopic + market. */
export function planQueries(context: TopicContext, limit = 12): string[] {
  const subtopics = [
    ...context.categories,
    ...Object.values(context.dimensions),
    ...context.authorityQueries.map((query) => query.replace(/\b(Pakistan|Qatar|Dubai|London|Europe|Tokyo|Japan)\b/gi, "").trim()),
  ];
  const queries: string[] = [];
  for (const subject of context.subjects) {
    for (const subtopic of subtopics.slice(0, Math.ceil(limit / context.subjects.length))) {
      const query = assemble(subject, subtopic, context.market);
      const validation = validateQuery(query, context);
      if (validation.valid && !queries.includes(query)) queries.push(query);
      if (queries.length >= limit) return queries;
    }
  }
  return queries;
}

/** Gap expansions use the topic-specific subtopic, never the bare dimension. */
export function expandQueries(
  gaps: readonly { dimension: string }[],
  context: TopicContext,
  limit = 8,
): string[] {
  const queries: string[] = [];
  for (const gap of gaps) {
    const subtopic = context.dimensions[gap.dimension] ?? `${context.label} ${gap.dimension}`;
    const query = assemble(context.subjects[0] ?? context.industry, subtopic, context.market);
    const validation = validateQuery(query, context);
    if (!validation.valid) continue;
    if (!queries.includes(query)) queries.push(query);
    if (queries.length >= limit) break;
  }
  return queries;
}

/** Safe fallback when a model-supplied query drops context: rewrite or reject. */
export function enforceTopic(query: string, context: TopicContext): string | null {
  return validateQuery(query, context).valid ? query : null;
}
