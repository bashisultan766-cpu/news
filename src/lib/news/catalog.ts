/**
 * Canonical Newsroom domain catalog:
 *   - 4 Newspapers (Global, Urban, Spanish, Sports)
 *   - 20 Categories (shared identically across all 4 newspapers)
 *   - 10 Priority Authentic Channels (+ Tier-2 reputable fallbacks)
 *   - 15 Approved Columnists & Beats (strict closed list — never invent names)
 *   - 8 Inmate Editorial Suitability Criteria
 *
 * Pure data + deterministic helpers (client-safe, zero Node imports).
 */

export const NEWSPAPERS = [
  {
    id: "global",
    label: "Global Newspaper",
    shortLabel: "Global",
    region: "us-en",
    language: "en",
    description:
      "U.S. & world headlines curated for U.S. readers and inmates across all 20 sections.",
  },
  {
    id: "urban",
    label: "Urban Newspaper",
    shortLabel: "Urban",
    region: "us-en",
    language: "en",
    description:
      "Urban culture, hip-hop, community voices, lifestyle, justice, and U.S. news for inmates.",
  },
  {
    id: "spanish",
    label: "Spanish Newspaper",
    shortLabel: "Spanish",
    region: "es-us",
    language: "es",
    description:
      "U.S. Hispanic & Spanish-language journalism for Spanish-speaking inmates; revamps strictly in Spanish.",
  },
  {
    id: "sports",
    label: "Sports Newspaper",
    shortLabel: "Sports",
    region: "us-en",
    language: "en",
    description:
      "U.S. & global sports, leagues, athlete stories, mindset, and fitness for inmates.",
  },
] as const;

export type NewspaperId = (typeof NEWSPAPERS)[number]["id"];
export type Newspaper = (typeof NEWSPAPERS)[number];

export const NEWS_CATEGORIES = [
  { id: "celebrity-gossip", label: "Celebrity Gossip", shortLabel: "Celebrity Gossip" },
  { id: "fashion-health-fitness", label: "Fashion, Health and Fitness", shortLabel: "Fashion & Fitness" },
  { id: "inmate-education", label: "Inmate Education", shortLabel: "Inmate Education" },
  { id: "politics", label: "Politics", shortLabel: "Politics" },
  { id: "rags-to-riches", label: "Rags to Riches", shortLabel: "Rags to Riches" },
  {
    id: "criminal-law-sentencing",
    label: "Criminal Law / Inmate Sentencing Guidelines",
    shortLabel: "Criminal Law",
  },
  { id: "inmate-news", label: "Inmate News", shortLabel: "Inmate News" },
  { id: "entertainment", label: "Entertainment", shortLabel: "Entertainment" },
  { id: "exclusive", label: "Exclusive", shortLabel: "Exclusive" },
  { id: "social-media-travel", label: "Social Media and Travel", shortLabel: "Social & Travel" },
  { id: "most-expensive", label: "Most Expensive", shortLabel: "Most Expensive" },
  { id: "comics-puzzles-humor", label: "Comics, Puzzles and Humor", shortLabel: "Comics & Humor" },
  { id: "horoscopes", label: "Horoscopes", shortLabel: "Horoscopes" },
  { id: "technology", label: "Technology", shortLabel: "Technology" },
  {
    id: "mailcall-subscription",
    label: "MailCall Subscription Advertisement",
    shortLabel: "MailCall Ad",
  },
  { id: "how-to", label: "How to", shortLabel: "How to" },
  { id: "music", label: "Music", shortLabel: "Music" },
  { id: "faith-and-hope", label: "Faith and Hope", shortLabel: "Faith & Hope" },
  { id: "real-estate", label: "Real Estate", shortLabel: "Real Estate" },
  { id: "sports", label: "Sports", shortLabel: "Sports" },
] as const;

export type NewsCategoryId = (typeof NEWS_CATEGORIES)[number]["id"];
export type NewsCategory = (typeof NEWS_CATEGORIES)[number];

export const PRIORITY_CHANNELS = [
  { id: "nbc", name: "NBC News", domains: ["nbcnews.com", "nbc.com"] },
  { id: "msn", name: "MSN", domains: ["msn.com"] },
  { id: "hiphopdx", name: "HipHopDX", domains: ["hiphopdx.com"] },
  { id: "tmz", name: "TMZ", domains: ["tmz.com"] },
  { id: "abc", name: "ABC News", domains: ["abcnews.go.com", "abcnews.com", "abc.com"] },
  { id: "cnn", name: "CNN", domains: ["cnn.com", "cnnespanol.cnn.com"] },
  {
    id: "hollywood-gossip",
    name: "The Hollywood Gossip",
    domains: ["thehollywoodgossip.com", "hollywoodgossip.com"],
  },
  { id: "people", name: "People", domains: ["people.com", "peopleenespanol.com"] },
  { id: "nypost", name: "New York Post", domains: ["nypost.com"] },
  { id: "pagesix", name: "Page Six", domains: ["pagesix.com"] },
] as const;

export type Columnist = {
  id: string;
  name: string;
  beat: string;
  categories: readonly NewsCategoryId[];
};

/**
 * STRICT CLOSED ROSTER: Only these 15 columnists may ever appear in
 * `By Columnist` on revamped articles. Never invent or alter names.
 */
export const COLUMNISTS: readonly Columnist[] = [
  {
    id: "jake-harrison",
    name: "Jake Harrison",
    beat: "Inside the Lines: Sports News & Analysis",
    categories: ["sports"],
  },
  {
    id: "angela-morris",
    name: "Angela Morris, Columnist",
    beat: "Voice of a Prison Wife",
    categories: ["inmate-news", "mailcall-subscription", "faith-and-hope"],
  },
  {
    id: "jordan-blake",
    name: "Jordan Blake, Music Editor",
    beat: "Music",
    categories: ["music"],
  },
  {
    id: "andre-williams",
    name: "Andre Williams",
    beat: "Inmate Columnist",
    categories: ["inmate-news", "inmate-education", "mailcall-subscription"],
  },
  {
    id: "ava-mitchel",
    name: "Ava Mitchel",
    beat: "Culture & Travel",
    categories: ["social-media-travel", "comics-puzzles-humor"],
  },
  {
    id: "jordan-mitchell",
    name: "Jordan Mitchell",
    beat: "Exclusive",
    categories: ["exclusive"],
  },
  {
    id: "megan-scott",
    name: "Megan Scott",
    beat: "Technology",
    categories: ["technology"],
  },
  {
    id: "sophia-bennett",
    name: "Sophia Bennett",
    beat: "Horoscope & Cosmic Insights Writer",
    categories: ["horoscopes"],
  },
  {
    id: "thomas-collins",
    name: "Thomas Collins",
    beat: "Legal & Government Affairs Reporter",
    categories: ["criminal-law-sentencing", "politics"],
  },
  {
    id: "jason-parker",
    name: "Jason Parker",
    beat: "Mindset and Habit Building Specialist",
    categories: ["how-to", "inmate-education", "faith-and-hope"],
  },
  {
    id: "lauren-mitchell",
    name: "Lauren Mitchell",
    beat: "Beyond the Spotlight: Entertainment & Celebrities",
    categories: ["entertainment", "celebrity-gossip"],
  },
  {
    id: "david-reynolds",
    name: "David Reynolds",
    beat: "Business Growth Expert",
    categories: ["rags-to-riches"],
  },
  {
    id: "king-dbmf-love",
    name: "King DBMF Love",
    beat: "Heart Talks: Relationship & Family Advice",
    categories: ["faith-and-hope", "mailcall-subscription"],
  },
  {
    id: "eric-donovan",
    name: "Eric Donovan",
    beat: "Strong Inside: Health & Fitness Guide",
    categories: ["fashion-health-fitness"],
  },
  {
    id: "isabella-laurent",
    name: "Isabella Laurent",
    beat: "Luxury Living & Property Writer",
    categories: ["real-estate", "most-expensive"],
  },
] as const;

/** Default primary columnist per category (always one of the 15 approved columnists). */
const CATEGORY_PRIMARY_COLUMNIST: Record<NewsCategoryId, string> = {
  "celebrity-gossip": "lauren-mitchell",
  "fashion-health-fitness": "eric-donovan",
  "inmate-education": "andre-williams",
  politics: "thomas-collins",
  "rags-to-riches": "david-reynolds",
  "criminal-law-sentencing": "thomas-collins",
  "inmate-news": "andre-williams",
  entertainment: "lauren-mitchell",
  exclusive: "jordan-mitchell",
  "social-media-travel": "ava-mitchel",
  "most-expensive": "isabella-laurent",
  "comics-puzzles-humor": "ava-mitchel",
  horoscopes: "sophia-bennett",
  technology: "megan-scott",
  "mailcall-subscription": "angela-morris",
  "how-to": "jason-parker",
  music: "jordan-blake",
  "faith-and-hope": "king-dbmf-love",
  "real-estate": "isabella-laurent",
  sports: "jake-harrison",
};

export const INMATE_CRITERIA = [
  { id: "usRelevance", label: "Relevance to U.S. readers" },
  { id: "inmateSuitability", label: "Suitability for inmates" },
  { id: "positiveValue", label: "Positive or uplifting value" },
  { id: "educationalValue", label: "Educational value (Moderate+)" },
  { id: "contentSensitivity", label: "Content sensitivity" },
  { id: "evergreenValue", label: "Evergreen value" },
  { id: "timelessOneMonth", label: "Timeless news (works ≥ 1 month)" },
  { id: "feelsUpdated", label: "Updated (does not feel old)" },
] as const;

export type InmateCriterionId = (typeof INMATE_CRITERIA)[number]["id"];

export function newspaperById(id: string): Newspaper | undefined {
  return NEWSPAPERS.find((paper) => paper.id === id);
}

export function categoryById(id: string): NewsCategory | undefined {
  return NEWS_CATEGORIES.find((category) => category.id === id);
}

export function categoryLabel(id: string): string {
  return categoryById(id)?.label ?? (id === "custom" ? "Custom research" : "Inmate News");
}

export function findColumnistByName(name: string): Columnist | undefined {
  const clean = name.trim().toLowerCase();
  if (!clean) return undefined;
  return COLUMNISTS.find(
    (col) =>
      col.name.toLowerCase() === clean ||
      col.name.split(",")[0]!.trim().toLowerCase() === clean ||
      col.id === clean,
  );
}

const CUSTOM_BEAT_RULES: readonly { pattern: RegExp; columnistId: string }[] = [
  { pattern: /\b(wife|spouse|prison marriage|partner|visit(?:ation)?)\b/, columnistId: "angela-morris" },
  { pattern: /\b(nfl|nba|mlb|nhl|ufc|boxing|football|basketball|baseball|soccer|sports?|athlete|coach)\b/, columnistId: "jake-harrison" },
  { pattern: /\b(hip[- ]?hop|rap|rapper|album|grammy|concert|music|billboard|singer|songwriter)\b/, columnistId: "jordan-blake" },
  { pattern: /\b(horoscope|zodiac|astrolog(?:y|ical)|aries|taurus|gemini|scorpio|pisces)\b/, columnistId: "sophia-bennett" },
  { pattern: /\b(tech(?:nology)?|ai|artificial intelligence|software|app|robot|cyber|space|nasa|gadget)\b/, columnistId: "megan-scott" },
  { pattern: /\b(fitness|workout|nutrition|diet|exercise|gym|health|fashion|grooming|wellness)\b/, columnistId: "eric-donovan" },
  { pattern: /\b(real estate|mansion|housing|mortgage|penthouse|architecture|property|luxury|auction|expensive|yacht)\b/, columnistId: "isabella-laurent" },
  { pattern: /\b(sentenc(?:ing|e)|parole|clemency|first step act|criminal law|supreme court|congress|politics|legislation|bill)\b/, columnistId: "thomas-collins" },
  { pattern: /\b(business|entrepreneur|startup|founder|millionaire|rags to riches|comeback|investing|wealth)\b/, columnistId: "david-reynolds" },
  { pattern: /\b(family|relationship|heart talk|parenting|children|letter|reunite|forgiveness)\b/, columnistId: "king-dbmf-love" },
  { pattern: /\b(habit|mindset|discipline|routine|productivity|how to|budget(?:ing)?|self[- ]improvement|meditat)\b/, columnistId: "jason-parker" },
  { pattern: /\b(movie|film|tv|television|netflix|celebrity|gossip|red carpet|oscar|emmy|actor|actress)\b/, columnistId: "lauren-mitchell" },
  { pattern: /\b(travel|vacation|social media|viral|tiktok|culture|humor|comedy|puzzle|comic)\b/, columnistId: "ava-mitchel" },
  { pattern: /\b(exclusive|special report|inside look|behind the scenes)\b/, columnistId: "jordan-mitchell" },
];

/**
 * Resolve an approved columnist for a category (+ optional story text hints).
 * Guaranteed to return one of the 15 approved columnists.
 */
export function columnistForCategory(categoryId: string, contextText = ""): Columnist {
  const text = contextText.toLowerCase();
  if (categoryId === "inmate-news" && /\b(wife|spouse|marriage|family|letter|visit|partner)\b/.test(text)) {
    return COLUMNISTS.find((c) => c.id === "angela-morris")!;
  }
  if (categoryId === "inmate-education" && /\b(habit|mindset|discipline|routine|goal|meditat|study)\b/.test(text)) {
    return COLUMNISTS.find((c) => c.id === "jason-parker")!;
  }
  if (categoryId === "faith-and-hope") {
    if (/\b(wife|spouse|prison family)\b/.test(text)) {
      return COLUMNISTS.find((c) => c.id === "angela-morris")!;
    }
    if (/\b(habit|mindset|routine|discipline)\b/.test(text)) {
      return COLUMNISTS.find((c) => c.id === "jason-parker")!;
    }
  }
  const primaryId = CATEGORY_PRIMARY_COLUMNIST[categoryId as NewsCategoryId];
  if (primaryId) {
    return COLUMNISTS.find((c) => c.id === primaryId) ?? COLUMNISTS[3]!;
  }
  for (const rule of CUSTOM_BEAT_RULES) {
    if (rule.pattern.test(text)) {
      return COLUMNISTS.find((c) => c.id === rule.columnistId) ?? COLUMNISTS[3]!;
    }
  }
  return COLUMNISTS[3]!;
}

export function isPriorityChannelDomain(domainOrUrl: string): boolean {
  const lower = domainOrUrl.toLowerCase();
  return PRIORITY_CHANNELS.some((channel) =>
    channel.domains.some((domain) => lower === domain || lower.endsWith(`.${domain}`) || lower.includes(`//${domain}`) || lower.includes(`.${domain}/`)),
  );
}
