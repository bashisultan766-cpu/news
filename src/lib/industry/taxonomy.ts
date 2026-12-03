/**
 * Client-safe industry taxonomy for Brand Forge.
 *
 * The taxonomy is a set of reusable research/strategy profiles, not a closed
 * list of allowed brands. Classification may fall back to a broad profile and
 * operators can register custom profiles at runtime; unknown or ambiguous
 * businesses are always reported with low confidence and need confirmation.
 */

export type IndustryProfile = {
  id: string;
  label: string;
  parent: string;
  /** Narrow commercial niche, e.g. "athletic footwear" vs "sports". */
  niche: string;
  keywords: string[];
  subcategories: string[];
  businessModels: string[];
  audienceMotivations: string[];
  visualCodes: string[];
  clichesToAvoid: string[];
  paletteGuidance: string;
  typographyGuidance: string;
  regulatoryNotes: string[];
  researchQueries: string[];
  namingTerritories: string[];
  applications: string[];
};

const BASE: Omit<IndustryProfile, "id" | "label" | "parent" | "niche" | "keywords" | "subcategories" | "businessModels" | "audienceMotivations" | "visualCodes" | "clichesToAvoid" | "paletteGuidance" | "typographyGuidance" | "regulatoryNotes" | "researchQueries" | "namingTerritories" | "applications"> = {};

function profile(input: IndustryProfile): IndustryProfile {
  return { ...BASE, ...input };
}

export const INDUSTRY_TAXONOMY: readonly IndustryProfile[] = [
  profile({
    id: "sportswear", label: "Sportswear & athletic apparel", parent: "Sports", niche: "performance sportswear",
    keywords: ["sportswear", "athletic", "activewear", "gym", "fitness", "training", "jersey", "workout", "running", "football club", "sports club", "athlete", "football boot", "tracksuit", "sports equipment"],
    subcategories: ["performance apparel", "athletic footwear", "team kits", "gym & fitness", "sports equipment", "sports technology", "sports nutrition", "sports events"],
    businessModels: ["direct-to-consumer", "retail", "team licensing", "subscription"],
    audienceMotivations: ["performance", "identity", "belonging", "durability"],
    visualCodes: ["kinetic diagonals", "technical grids", "high-contrast performance colour", "bold condensed type"],
    clichesToAvoid: ["generic swoosh", "speed blur", "checkerboard finish", "clipboard athlete silhouette"],
    paletteGuidance: "Use one high-energy signature plus a deep technical neutral; reserve a single accent for performance cues.",
    typographyGuidance: "Condensed grotesk or engineered sans with tight tracking; numerals must be as considered as letters.",
    regulatoryNotes: ["Avoid unverified performance or injury-prevention claims", "Check sponsorship and team-logo permissions"],
    researchQueries: ["performance sportswear positioning 2026", "athletic footwear visual language", "team kit identity conventions"],
    namingTerritories: ["motion", "force", "endurance", "edge", "club"],
    applications: ["jersey", "training tee", "shorts", "shoe box", "woven label", "hang tag", "gym signage", "event banner", "social launch kit"],
  }),
  profile({
    id: "luxury-fashion", label: "Luxury fashion & couture", parent: "Fashion", niche: "couture and bridal",
    keywords: ["luxury fashion", "couture", "bridal", "boutique", "fashion house", "accessories", "handbag", "jewellery", "jewelry", "designer wear", "tailoring"],
    subcategories: ["couture", "bridal", "ready-to-wear", "leather goods", "jewellery", "accessories"],
    businessModels: ["made-to-measure", "boutique retail", "appointment studio", "luxury e-commerce"],
    audienceMotivations: ["status", "craft", "exclusivity", "longevity"],
    visualCodes: ["editorial whitespace", "high-contrast serif", "metallic restraint", "delicate detailing"],
    clichesToAvoid: ["generic crown", "ornate crest", "overused script", "champagne gradient"],
    paletteGuidance: "Ink, paper and one restrained metallic; proportion should follow editorial hierarchy rather than a fixed formula.",
    typographyGuidance: "High-contrast serif with generous tracking; body copy in a quiet humanist sans.",
    regulatoryNotes: ["Do not imply certification of gemstones or materials without evidence", "Respect designer and atelier trademarks"],
    researchQueries: ["luxury fashion visual identity 2026", "bridal packaging conventions", "couture wordmark trends"],
    namingTerritories: ["heritage", "atelier", "forms of address", "fabric", "light"],
    applications: ["garment label", "hanger branding", "garment bag", "tissue paper", "luxury shopping bag", "measurement form", "alterations card", "client handover folder"],
  }),
  profile({
    id: "beauty-wellness", label: "Beauty, skincare & wellness", parent: "Lifestyle", niche: "beauty and personal care",
    keywords: ["beauty", "skincare", "cosmetics", "salon", "hair salon", "spa", "wellness", "fragrance", "derma", "makeup"],
    subcategories: ["skincare", "hair salon", "cosmetics", "fragrance", "spa & wellness"],
    businessModels: ["retail", "subscription", "appointment service", "clinic"],
    audienceMotivations: ["care", "confidence", "ritual", "trust"],
    visualCodes: ["soft geometry", "clean containers", "botanical restraint", "skin-tone neutrals"],
    clichesToAvoid: ["generic leaf icon", "pink gradient", "flower clip-art", "endless serif flourish"],
    paletteGuidance: "Warm neutrals with one confident chromatic accent; avoid default pastel sameness.",
    typographyGuidance: "Refined sans or transitional serif with generous leading; ingredient copy must stay legible.",
    regulatoryNotes: ["Avoid unverified efficacy or medical claims", "Check cosmetic ingredient labelling rules"],
    researchQueries: ["skincare brand identity 2026", "salon visual conventions", "wellness packaging trends"],
    namingTerritories: ["ritual", "clarity", "care", "glow", "botanical"],
    applications: ["product bottle", "dropper box", "label", "sticker", "salon signage", "treatment menu", "social campaign"],
  }),
  profile({
    id: "healthcare", label: "Healthcare & dental", parent: "Health", niche: "clinical services and health technology",
    keywords: ["dental", "dentist", "clinic", "healthcare", "medical", "hospital", "health platform", "pharma", "medical technology", "patient", "therapy", "diagnostic"],
    subcategories: ["dental practice", "medical clinic", "health technology", "pharmaceutical", "mental health", "diagnostics"],
    businessModels: ["private practice", "subscription care", "B2B health technology", "retail pharmacy"],
    audienceMotivations: ["trust", "safety", "calm", "competence"],
    visualCodes: ["clinical calm", "precise geometry", "warm humanity", "clear signage"],
    clichesToAvoid: ["generic tooth", "blue gradient", "red cross", "smiling stock-photo clip-art"],
    paletteGuidance: "Calm, high-contrast neutrals with one reassuring accent; accessibility and contrast are mandatory.",
    typographyGuidance: "Humanist sans with open counters and generous spacing; avoid decorative faces in patient-facing copy.",
    regulatoryNotes: ["No unsupported clinical outcome claims", "Advertising and patient-data rules vary by jurisdiction", "Do not imply regulatory approval"],
    researchQueries: ["dental practice branding 2026", "healthcare visual identity trust signals", "patient experience design"],
    namingTerritories: ["care", "precision", "calm", "local", "assurance"],
    applications: ["appointment card", "patient form", "service brochure", "clinic signage", "staff uniform", "digital patient interface"],
  }),
  profile({
    id: "hospitality-food", label: "Hospitality, food & beverage", parent: "Hospitality", niche: "restaurant and drink brands",
    keywords: ["restaurant", "cafe", "coffee", "hospitality", "hotel", "food", "beverage", "bakery", "bar", "brewery", " catering", "dining", "water", "mineral water", "bottled water", "spring water", "hydrate", "hydration"],
    subcategories: ["restaurant", "cafe & coffee", "hotel", "bakery", "craft beverage", "catering"],
    businessModels: ["dine-in", "quick service", "hospitality group", "retail food", "subscription"],
    audienceMotivations: ["taste", "occasion", "comfort", "discovery"],
    visualCodes: ["tactile materials", "warm signal colour", "hand-drawn restraint", "editorial menu grids"],
    clichesToAvoid: ["generic fork and knife", "chalkboard type", "steam lines", "vintage badge overload"],
    paletteGuidance: "Appetite-forward warm base with a single ownable accent; test readability on menus and signage.",
    typographyGuidance: "Characterful display face paired with a highly legible menu face.",
    regulatoryNotes: ["Food labelling and allergen rules", "Alcohol advertising restrictions where relevant"],
    researchQueries: ["restaurant identity 2026", "coffee packaging visual trends", "hospitality menu design"],
    namingTerritories: ["place", "gathering", "flavour", "craft", "ritual"],
    applications: ["menu", "takeaway cup", "shopper", "label", "signage", "uniform", "social campaign"],
  }),
  profile({
    id: "technology", label: "Technology, SaaS & AI", parent: "Technology", niche: "software and digital platforms",
    keywords: ["saas", "software", "technology", "ai", "platform", "app", "digital product", "dashboard", "startup", "developer tools", "cloud", "data"],
    subcategories: ["SaaS", "AI product", "developer tools", "consumer app", "fintech platform", "marketplace"],
    businessModels: ["subscription", "freemium", "B2B licence", "usage-based"],
    audienceMotivations: ["efficiency", "control", "clarity", "trust"],
    visualCodes: ["modular geometry", " restrained glow-free accents", "interface-first grids", "monospaced detail"],
    clichesToAvoid: ["generic hexagon", "gradient blob", "neon glow", "circuit-board motif"],
    paletteGuidance: "Neutral interface base plus one functional accent; accessibility contrast is non-negotiable.",
    typographyGuidance: "Geometric sans for UI, with a distinct display voice for campaigns; numerals need tabular alignment.",
    regulatoryNotes: ["Do not imply AI capabilities the product does not have", "Privacy and data-handling claims need evidence"],
    researchQueries: ["SaaS brand identity 2026", "AI product visual language", "developer tooling branding"],
    namingTerritories: ["signal", "flow", "vector", "clarity", "system"],
    applications: ["app icon", "dashboard identity", "web banner", "launch campaign", "presentation system", "device mockup"],
  }),
  profile({
    id: "finance", label: "Financial services", parent: "Finance", niche: "banking, fintech and advice",
    keywords: ["bank", "finance", "financial", "fintech", "insurance", "investment", "accounting", "wealth", "payment", "credit union"],
    subcategories: ["retail banking", "fintech", "insurance", "investment", "accounting"],
    businessModels: ["subscription", "transaction fees", "advice retainer", "institutional"],
    audienceMotivations: ["security", "clarity", "growth", "trust"],
    visualCodes: ["stable geometry", "confident navy or ink", "precise data display", "restrained motion"],
    clichesToAvoid: ["generic upward arrow", "globe grid", "stacked coins", "blue-only sameness"],
    paletteGuidance: "Trustworthy deep neutral with one differentiating accent; avoid category-default blue without reason.",
    typographyGuidance: "Authoritative serif or sober grotesk with tabular numerals and clear hierarchy.",
    regulatoryNotes: ["Financial promotions require disclaimers and approval in many markets", "Never guarantee returns"],
    researchQueries: ["fintech brand systems 2026", "banking visual trust signals", "financial services naming"],
    namingTerritories: ["trust", "motion", "balance", "horizon", "foundation"],
    applications: ["card", "app interface", "statement", "brochure", "branch signage", "presentation"],
  }),
  profile({
    id: "real-estate", label: "Real estate, architecture & interiors", parent: "Built environment", niche: "property and spatial design",
    keywords: ["real estate", "property", "architecture", "architect", "interior", "construction", "developer", "realtor", "building", "renovation", "landscape"],
    subcategories: ["residential property", "commercial property", "architecture practice", "interior design", "construction"],
    businessModels: ["agency commission", "developer sales", "design retainer", "project delivery"],
    audienceMotivations: ["security", "taste", "investment", "place"],
    visualCodes: ["architectural grids", "measured monoline", "material swatches", "editorial photography"],
    clichesToAvoid: ["generic house icon", "skyline silhouette", "blueprint cliché", "luxury gold script"],
    paletteGuidance: "Material-led neutrals with a precise accent; typography and space carry the premium signal.",
    typographyGuidance: "Grid-disciplined grotesk or elegant serif; captions and measurements must be precise.",
    regulatoryNotes: ["Property advertising rules", "Do not imply planning permission or certifications"],
    researchQueries: ["architecture studio identity 2026", "real estate branding trends", "interior design portfolio systems"],
    namingTerritories: ["place", "form", "line", "ground", "dwelling"],
    applications: ["signage", "brochure", "property board", "business card", "portfolio", "site hoarding"],
  }),
  profile({
    id: "education", label: "Education & training", parent: "Education", niche: "learning institutions and courses",
    keywords: ["education", "school", "university", "college", "academy", "training", "course", "learning", "tutoring", "edtech"],
    subcategories: ["school", "higher education", "online course", "vocational training", "edtech"],
    businessModels: ["tuition", "subscription", "institutional", "licensing"],
    audienceMotivations: ["progress", "belonging", "opportunity", "trust"],
    visualCodes: ["open geometry", "confident typography", "human photography", "clear wayfinding"],
    clichesToAvoid: ["open book icon", "graduation cap", "apple on desk", "primary-colour playground"],
    paletteGuidance: "Warm, optimistic base with a rigorous accent; legibility in classrooms and screens matters.",
    typographyGuidance: "Friendly but credible sans; reading-grade body copy and clear hierarchy.",
    regulatoryNotes: ["Do not imply accreditation without evidence", "Safeguarding requirements for child-facing brands"],
    researchQueries: ["education brand identity 2026", "edtech visual systems", "school prospectus design"],
    namingTerritories: ["growth", "light", "path", "community", "future"],
    applications: ["prospectus", "campus signage", "uniform", "course deck", "certificate", "social campaign"],
  }),
  profile({
    id: "industrial", label: "Industrial, manufacturing & sustainability", parent: "Industry", niche: "B2B production and technical goods",
    keywords: ["industrial", "manufacturing", "engineering", "logistics", "sustainability", "energy", "chemical", "factory", "supply chain", "b2b", "agriculture", "recycling"],
    subcategories: ["manufacturing", "engineering", "logistics", "renewable energy", "agriculture", "B2B services"],
    businessModels: ["contract manufacturing", "B2B sales", "distribution", "service contracts"],
    audienceMotivations: ["reliability", "precision", "scale", "responsibility"],
    visualCodes: ["system grids", "functional colour coding", "technical diagrams", "durable materials"],
    clichesToAvoid: ["generic gear", "factory clip-art", "green leaf on everything", "blue-collar stock photo"],
    paletteGuidance: "Functional, high-visibility palette with safety and accessibility considered first.",
    typographyGuidance: "Industrial grotesk with tabular data and clear labelling across languages.",
    regulatoryNotes: ["Safety and certification markings must be accurate", "Environmental claims require evidence"],
    researchQueries: ["industrial brand identity 2026", "B2B manufacturing positioning", "sustainability claims guidance"],
    namingTerritories: ["system", "force", "standard", "flow", "material"],
    applications: ["equipment decal", "safety signage", "product catalogue", "vehicle livery", "website", "trade-show stand"],
  }),
  profile({
    id: "creative-media", label: "Creative, media & entertainment", parent: "Creative", niche: "studios, agencies and content brands",
    keywords: ["agency", "studio", "media", "music", "film", "publishing", "game", "creative", "design studio", "photography", "podcast", "entertainment"],
    subcategories: ["design studio", "music", "film & video", "publishing", "gaming", "photography"],
    businessModels: ["project retainer", "licensing", "subscription", "ticket sales"],
    audienceMotivations: ["originality", "taste", "community", "expression"],
    visualCodes: ["editorial experimentation", "strong typographic voice", "generated imagery", "motion-first thinking"],
    clichesToAvoid: ["camera icon", "film strip", "musical note", "generic play button"],
    paletteGuidance: "A distinctive, ownable palette that can survive motion and social cropping.",
    typographyGuidance: "Expressive display paired with a workhorse text face; variable type is welcome.",
    regulatoryNotes: ["Music, image and likeness rights", "Do not reproduce existing IP"],
    researchQueries: ["creative studio identity 2026", "music label visual systems", "editorial design trends"],
    namingTerritories: ["signal", "frame", "frequency", "studio", "voice"],
    applications: ["social kit", "poster", "cover art", "presentation", "merchandise", "website"],
  }),
  profile({
    id: "automotive", label: "Automotive & mobility", parent: "Transport", niche: "vehicles, parts and mobility services",
    keywords: ["automotive", "car", "vehicle", "motorcycle", "ev", "mobility", "tyre", "tire", "car parts", "garage", "fleet"],
    subcategories: ["car brand", "EV mobility", "parts & tyres", "garage services", "fleet"],
    businessModels: ["retail", "subscription", "service", "manufacturing"],
    audienceMotivations: ["performance", "reliability", "status", "freedom"],
    visualCodes: ["precision monoline", "aerodynamic curves", "technical numerals", "high-contrast photography"],
    clichesToAvoid: ["speed lines", "generic wheel", "checkered flag", "chrome gradient"],
    paletteGuidance: "Strong neutral plus a performance accent; contrast must work on vehicle wraps and small screens.",
    typographyGuidance: "Engineered sans with tabular numerals and strong wordmark spacing.",
    regulatoryNotes: ["Do not imply safety or emissions certifications", "Vehicle advertising rules"],
    researchQueries: ["automotive identity 2026", "EV branding conventions", "mobility service design"],
    namingTerritories: ["drive", "motion", "vector", "horizon", "torque"],
    applications: ["vehicle wrap", "badge", "showroom signage", "brochure", "service card", "social campaign"],
  }),
  profile({
    id: "retail-consumer", label: "Retail & consumer products", parent: "Retail", niche: "everyday consumer goods",
    keywords: ["retail", "consumer", "shop", "store", "grocery", "home goods", "furniture", "electronics", "gift", "marketplace"],
    subcategories: ["grocery", "homeware", "furniture", "electronics", "gift retail", "marketplace"],
    businessModels: ["brick-and-mortar", "e-commerce", "omnichannel", "subscription box"],
    audienceMotivations: ["value", "convenience", "discovery", "trust"],
    visualCodes: ["shelf impact", "clear hierarchy", "ownable colour blocks", "friendly geometry"],
    clichesToAvoid: ["generic starburst", "dollar sign", "shopping bag clip-art", "four-colour sameness"],
    paletteGuidance: "Shelf-first palette with a single dominant signal colour; price communication must stay legible.",
    typographyGuidance: "Highly legible sans with strong numerals and consistent packaging hierarchy.",
    regulatoryNotes: ["Retail pricing and claims rules", "Product labelling requirements"],
    researchQueries: ["retail brand identity 2026", "consumer packaging shelf impact", "e-commerce visual systems"],
    namingTerritories: ["everyday", "find", "good", "home", "market"],
    applications: ["shopper", "shelf label", "sticker", "receipt", "window signage", "social campaign"],
  }),
  profile({
    id: "general-business", label: "General business", parent: "General", niche: "uncertain or cross-industry",
    keywords: [],
    subcategories: [],
    businessModels: [],
    audienceMotivations: ["clarity", "trust", "value"],
    visualCodes: ["clear hierarchy", "restrained colour", "legible typography"],
    clichesToAvoid: ["generic globe", "lightbulb idea", "ascending arrows"],
    paletteGuidance: "Use a restrained, legible palette until the industry is confirmed.",
    typographyGuidance: "Neutral, highly legible type until the category voice is known.",
    regulatoryNotes: ["No industry-specific claims should be made without confirmation"],
    researchQueries: ["general market research", "category discovery"],
    namingTerritories: ["clarity", "value", "trust"],
    applications: ["business card", "website", "presentation"],
  }),
];

const customProfiles = new Map<string, IndustryProfile>();

/** Register a user-defined sector. Unknown niches remain first-class citizens. */
export function registerIndustryProfile(input: IndustryProfile): void {
  customProfiles.set(input.id, profile(input));
}

export function allIndustryProfiles(): IndustryProfile[] {
  return [...INDUSTRY_TAXONOMY, ...customProfiles.values()];
}

export function industryProfileById(id: string): IndustryProfile | undefined {
  return allIndustryProfiles().find((item) => item.id === id);
}
