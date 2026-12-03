"""Static configuration for the Brand Forge research engine.

Everything here is deliberately data-only: category intent maps, region /
language presets, reputable outlet feeds and the authority domain registry.
Keeping it separate from the search implementation makes the credibility rules
easy to audit and to extend without touching request handling.
"""

from __future__ import annotations

from urllib.parse import quote

SERVICE_NAME = "brand-forge-research-engine"
SERVICE_VERSION = "1.0.0"

DEFAULT_CATEGORY = "global"
CUSTOM_CATEGORY = "custom"
DEFAULT_LIMIT = 5
SEARCH_TIMEOUT_SECONDS = 28.0
FEED_TIMEOUT_SECONDS = 7.0
CACHE_TTL_SECONDS = 600

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0 Safari/537.36 BrandForgeResearch/1.0"
)

# ---------------------------------------------------------------------------
# Categories
# ---------------------------------------------------------------------------

CATEGORY_CONFIG: dict[str, dict[str, object]] = {
    "global": {
        "label": "Global",
        "region": "wt-wt",
        "language": "en",
        "query": "world news",
        "aliases": ["world", "international", "global news"],
        "feeds": [
            "https://feeds.bbci.co.uk/news/world/rss.xml",
            "https://www.aljazeera.com/xml/rss/all.xml",
            "https://feeds.npr.org/1004/rss.xml",
            "https://feeds.skynews.com/feeds/rss/world.xml",
            "https://www.france24.com/en/rss",
            "https://rss.nytimes.com/services/xml/rss/nyt/World.xml",
            "https://feeds.washingtonpost.com/rss/world",
            "https://www.cbsnews.com/latest/rss/main",
            "https://feeds.nbcnews.com/nbcnews/public/news",
            "https://www.cnbc.com/id/100003114/device/rss/rss.html",
            "https://news.un.org/feed/subscribe/en/news/all/rss.xml",
            "https://www.euronews.com/rss?level=theme&name=news",
            "https://www.pbs.org/newshour/feeds/rss/headlines",
            "https://api.axios.com/feed/",
        ],
    },
    "white-americans": {
        "label": "White Americans / US Demographics",
        "region": "us-en",
        "language": "en",
        "query": "White Americans US demographics policy news",
        "aliases": [
            "white americans",
            "white american",
            "us demographics",
            "demographics",
            "american policy",
            "white working class",
        ],
        "feeds": [
            "https://feeds.npr.org/1001/rss.xml",
            "https://feeds.nbcnews.com/nbcnews/public/politics",
            "https://rss.politico.com/politics-news.xml",
            "https://api.axios.com/feed/",
            "https://www.pewresearch.org/feed/",
            "https://feeds.washingtonpost.com/rss/politics",
            "https://rss.nytimes.com/services/xml/rss/nyt/US.xml",
            "https://www.cbsnews.com/latest/rss/main",
            "https://www.pbs.org/newshour/feeds/rss/headlines",
        ],
    },
    "arab": {
        "label": "Arab & Middle East",
        "region": "xa-ar",
        "language": "en",
        "query": "Arab Middle East news today",
        "aliases": [
            "arab",
            "middle east",
            "arabic",
            "gulf",
            "mena",
            "palestine",
            "israel",
            "saudi",
        ],
        "feeds": [
            "https://www.aljazeera.com/xml/rss/all.xml",
            "https://feeds.bbci.co.uk/news/world/middle_east/rss.xml",
            "https://www.middleeasteye.net/rss",
            "https://www.france24.com/en/middle-east/rss",
            "https://rss.nytimes.com/services/xml/rss/nyt/MiddleEast.xml",
            "https://feeds.washingtonpost.com/rss/world",
            "https://www.euronews.com/rss?level=theme&name=news",
            "https://www.pbs.org/newshour/feeds/rss/headlines",
        ],
    },
    "african-black": {
        "label": "African & Black Community",
        "region": "za-en",
        "language": "en",
        "query": "African Black community news today",
        "aliases": [
            "african",
            "africa",
            "black community",
            "black america",
            "african american",
            "black",
            "diaspora",
        ],
        "feeds": [
            "https://www.africanews.com/feed/rss",
            "https://allafrica.com/tools/headlines/rdf/latest/headlines.rdf",
            "https://www.theroot.com/rss",
            "https://feeds.npr.org/1001/rss.xml",
            "https://feeds.bbci.co.uk/news/world/africa/rss.xml",
            "https://rss.nytimes.com/services/xml/rss/nyt/Africa.xml",
            "https://www.france24.com/en/africa/rss",
            "https://www.pbs.org/newshour/feeds/rss/headlines",
        ],
    },
    "spanish-latino": {
        "label": "Spanish / Hispanic / Latino",
        "region": "es-es",
        "language": "es",
        "query": "noticias latinas hispanas de hoy",
        "aliases": [
            "spanish",
            "hispanic",
            "latino",
            "latina",
            "latinx",
            "espanol",
            "español",
            "mexico",
            "latin america",
        ],
        "feeds": [
            "https://feeds.bbci.co.uk/mundo/rss.xml",
            "https://www.france24.com/es/rss",
            "https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada",
            "https://www.20minutos.es/rss/",
            "https://www.elmundo.es/rss/portada.xml",
            "https://www.lavanguardia.com/rss/home.xml",
            "https://www.clarin.com/rss/lo-ultimo/",
            "https://feeds.npr.org/1001/rss.xml",
        ],
    },
    "urban-culture": {
        "label": "Urban Culture",
        "region": "us-en",
        "language": "en",
        "query": "urban culture street culture music style news",
        "aliases": [
            "urban",
            "urban culture",
            "street culture",
            "hip hop",
            "hip-hop",
            "culture",
            "city life",
        ],
        "feeds": [
            "https://www.theroot.com/rss",
            "https://feeds.npr.org/1001/rss.xml",
            "https://feeds.npr.org/1003/rss.xml",
            "https://feeds.nbcnews.com/nbcnews/public/news",
            "https://www.rollingstone.com/music/music-news/feed/",
            "https://pitchfork.com/rss/news/",
            "https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml",
            "https://rss.nytimes.com/services/xml/rss/nyt/Music.xml",
            "https://rss.nytimes.com/services/xml/rss/nyt/Movies.xml",
            "https://rss.nytimes.com/services/xml/rss/nyt/Arts.xml",
            "https://rss.nytimes.com/services/xml/rss/nyt/Style.xml",
            "https://www.hollywoodreporter.com/feed/",
            "https://www.pbs.org/newshour/feeds/rss/headlines",
        ],
    },
    "us-sports": {
        "label": "US Sports",
        "region": "us-en",
        "language": "en",
        "query": "US sports news NFL NBA MLB NHL",
        "aliases": [
            "sports",
            "us sports",
            "nfl",
            "nba",
            "mlb",
            "nhl",
            "football",
            "basketball",
            "baseball",
            "hockey",
            "espn",
        ],
        "feeds": [
            "https://www.cbssports.com/rss/headlines/",
            "https://sports.yahoo.com/rss/",
            "https://sports.yahoo.com/nfl/rss/",
            "https://feeds.bbci.co.uk/sport/rss.xml",
            "https://feeds.washingtonpost.com/rss/sports",
            "https://feeds.nbcnews.com/nbcnews/public/news",
            "https://feeds.npr.org/1001/rss.xml",
        ],
    },
    CUSTOM_CATEGORY: {
        "label": "Custom research",
        "region": "wt-wt",
        "language": "en",
        "query": "top news today",
        "aliases": [],
        # No static category feeds: a custom topic must never be polluted with
        # unrelated general World RSS. Discovery comes from the live topic query.
        "feeds": [],
    },
}

# Topic relevance signals. A story must touch at least one of these phrases to
# appear in a specialised desk. `global` stays open, and a custom query supplies
# its own terms. Without this, broad public-radio feeds leak unrelated wire
# stories into every desk.
CATEGORY_TERMS: dict[str, tuple[str, ...]] = {
    "global": (),
    "white-americans": (
        "white american", "white working class", "demographic", "census",
        "racial", "race relations", "voter", "voting", "immigration",
        "border", "deportation", "ice ", "congress", "senate", "public policy",
        "american policy", "supreme court", "medicaid", "social security",
        "welfare", "school funding", "election", "governor", "lawmakers",
        "investigation", "commerce", "tariff", "budget", "justice", "house",
        "democrat", "republican", "gop",
    ),
    "arab": (
        "middle east", "israel", "palestine", "gaza", "iran", "iraq", "saudi",
        "arab", "egypt", "lebanon", "syria", "yemen", "qatar", "gulf",
        "netanyahu", "hamas", "emirates", "jordan", "kuwait", "cairo",
    ),
    "african-black": (
        "africa", "african", "black", "nigeria", "egypt", "kenya", "south africa",
        "diaspora", "guinea", "libya", "ethiopia", "ghana", "congo", "senegal",
        "tanzania", "uganda", "zimbabwe", "sudan", "morocco", "tunisia",
        "algeria", "eswatini", "cairo", "lagos", "nairobi", "ebola",
    ),
    "spanish-latino": (
        "españa", "espana", "spain", "español", "espanol", "latino", "latina",
        "hispanic", "méxico", "mexico", "latin america", "américa latina",
        "colombia", "argentina", "perú", "peru", "chile", "venezuela", "cuba",
        "puerto rico", "guatemala", "elecciones", "gobierno", "migrantes",
        "inmigrantes", "economía", "economia", "política", "politica",
        "vivienda", "parlamento", "congreso",
    ),
    "urban-culture": (
        "music", "musician", "band", "guitarist", "album", "song", "hip hop",
        "hip-hop", "rap", "street culture", "street", "fashion", "art",
        "festival", "parade", "dance", "film", "celebrity", "style",
        "nightlife", "mural", "sneaker", "culture", "the root", "rolling stone",
        "pitchfork", "hollywood",
    ),
    "us-sports": (
        "nfl", "nba", "mlb", "nhl", "football", "basketball", "baseball",
        "hockey", "soccer", "college football", "quarterback", "playoff",
        "game", "team", "coach", "match", "score", "league", "olympic",
        "sport", "tennis", "golf", "touchdown",
    ),
    # Custom topics supply their own query terms; no extra desk terms.
    "custom": (),
}

# Common abbreviations/synonyms that let a custom query find the same story
# when different outlets word the headline differently.
QUERY_EXPANSIONS: dict[str, tuple[str, ...]] = {
    "artificial": ("ai",),
    "intelligence": ("ai",),
    "ai": ("artificial", "intelligence"),
    "regulation": ("regulations",),
    "regulations": ("regulation",),
    "sports": ("sport", "nfl", "nba", "mlb", "nhl"),
    "election": ("vote", "voting", "campaign"),
    "climate": ("warming", "emissions", "environment"),
    "technology": ("tech", "software"),
    "health": ("healthcare", "medical"),
}

CATEGORY_ALIASES: dict[str, str] = {}
for _category_id, _config in CATEGORY_CONFIG.items():
    CATEGORY_ALIASES[_category_id.replace("-", " ")] = _category_id
    CATEGORY_ALIASES[_category_id] = _category_id
    for _alias in _config["aliases"]:  # type: ignore[union-attr]
        CATEGORY_ALIASES[str(_alias).lower()] = _category_id

# ---------------------------------------------------------------------------
# Region presets
# ---------------------------------------------------------------------------

REGION_PRESETS: dict[str, dict[str, str]] = {
    "wt-wt": {"hl": "en-US", "gl": "US", "ceid": "US:en", "language": "en", "label": "Worldwide"},
    "us-en": {"hl": "en-US", "gl": "US", "ceid": "US:en", "language": "en", "label": "United States"},
    "xa-ar": {"hl": "ar", "gl": "SA", "ceid": "SA:ar", "language": "ar", "label": "Arab world"},
    "xa-en": {"hl": "en-AE", "gl": "AE", "ceid": "AE:en", "language": "en", "label": "Arab world (English)"},
    "es-es": {"hl": "es-ES", "gl": "ES", "ceid": "ES:es", "language": "es", "label": "Spain"},
    "es-us": {"hl": "es-419", "gl": "US", "ceid": "US:es", "language": "es", "label": "US Spanish"},
    "za-en": {"hl": "en-ZA", "gl": "ZA", "ceid": "ZA:en", "language": "en", "label": "South Africa"},
    "uk-en": {"hl": "en-GB", "gl": "GB", "ceid": "GB:en", "language": "en", "label": "United Kingdom"},
}

# ---------------------------------------------------------------------------
# Authority registry
# ---------------------------------------------------------------------------

# domain: (display name, tier). Tier 1 = wire service / public broadcaster /
# primary research; tier 2 = major national newsroom; tier 3 = credible
# specialist or regional outlet. Only registered domains may enter a verified
# cluster.
AUTHORITY_DOMAINS: dict[str, tuple[str, int]] = {
    "reuters.com": ("Reuters", 1),
    "apnews.com": ("Associated Press", 1),
    "bbc.com": ("BBC News", 1),
    "bbc.co.uk": ("BBC News", 1),
    "bbci.co.uk": ("BBC News", 1),
    "npr.org": ("NPR", 1),
    "pbs.org": ("PBS NewsHour", 1),
    "voanews.com": ("VOA News", 1),
    "rferl.org": ("RFE/RL", 2),
    "un.org": ("UN News", 2),
    "aljazeera.com": ("Al Jazeera", 1),
    "pewresearch.org": ("Pew Research Center", 1),
    "bloomberg.com": ("Bloomberg", 1),
    "ft.com": ("Financial Times", 1),
    "nytimes.com": ("The New York Times", 1),
    "wsj.com": ("The Wall Street Journal", 1),
    "washingtonpost.com": ("The Washington Post", 1),
    "theguardian.com": ("The Guardian", 1),
    "economist.com": ("The Economist", 1),
    "cnn.com": ("CNN", 2),
    "nbcnews.com": ("NBC News", 2),
    "cbsnews.com": ("CBS News", 2),
    "abcnews.go.com": ("ABC News", 2),
    "abcnews.com": ("ABC News", 2),
    "usnews.com": ("U.S. News & World Report", 3),
    "theweek.com": ("The Week", 3),
    "standard.co.uk": ("The Standard", 3),
    "jpost.com": ("The Jerusalem Post", 2),
    "telegraph.co.uk": ("The Telegraph", 2),
    "usatoday.com": ("USA Today", 2),
    "latimes.com": ("Los Angeles Times", 2),
    "politico.com": ("Politico", 2),
    "axios.com": ("Axios", 2),
    "thehill.com": ("The Hill", 2),
    "news.sky.com": ("Sky News", 2),
    "skynews.com": ("Sky News", 2),
    "france24.com": ("France 24", 2),
    "dw.com": ("DW", 2),
    "euronews.com": ("Euronews", 2),
    "espn.com": ("ESPN", 2),
    "si.com": ("Sports Illustrated", 2),
    "cbssports.com": ("CBS Sports", 2),
    "theroot.com": ("The Root", 2),
    "telemundo.com": ("Telemundo", 2),
    "univision.com": ("Univision", 2),
    "elpais.com": ("El País", 2),
    "eltiempo.com": ("El Tiempo", 2),
    "clarin.com": ("Clarín", 2),
    "20minutos.es": ("20 Minutos", 2),
    "elmundo.es": ("El Mundo", 2),
    "lavanguardia.com": ("La Vanguardia", 2),
    "rtve.es": ("RTVE", 1),
    "africanews.com": ("Africanews", 2),
    "allafrica.com": ("AllAfrica", 2),
    "news24.com": ("News24", 2),
    "mg.co.za": ("Mail & Guardian", 2),
    "premiumtimesng.com": ("Premium Times", 2),
    "theafricareport.com": ("The Africa Report", 2),
    "middleeasteye.net": ("Middle East Eye", 2),
    "arabnews.com": ("Arab News", 2),
    "haaretz.com": ("Haaretz", 2),
    "timesofisrael.com": ("The Times of Israel", 2),
    "gulfnews.com": ("Gulf News", 2),
    "thenationalnews.com": ("The National", 2),
    "scmp.com": ("South China Morning Post", 2),
    "japantimes.co.jp": ("The Japan Times", 2),
    "smh.com.au": ("The Sydney Morning Herald", 2),
    "abc.net.au": ("ABC Australia", 2),
    "cbc.ca": ("CBC", 2),
    "theglobeandmail.com": ("The Globe and Mail", 2),
    "huffpost.com": ("HuffPost", 3),
    "vox.com": ("Vox", 3),
    "slate.com": ("Slate", 3),
    "theatlantic.com": ("The Atlantic", 3),
    "time.com": ("TIME", 2),
    "forbes.com": ("Forbes", 3),
    "cnbc.com": ("CNBC", 2),
    "marketwatch.com": ("MarketWatch", 3),
    "businessinsider.com": ("Business Insider", 3),
    "rollingstone.com": ("Rolling Stone", 3),
    "variety.com": ("Variety", 3),
    "hollywoodreporter.com": ("The Hollywood Reporter", 3),
    "billboard.com": ("Billboard", 3),
    "pitchfork.com": ("Pitchfork", 3),
    "complex.com": ("Complex", 3),
    "xxlmag.com": ("XXL", 3),
    "thegrio.com": ("TheGrio", 3),
    "essence.com": ("Essence", 3),
    "ebony.com": ("Ebony", 3),
    "bet.com": ("BET", 3),
    "nba.com": ("NBA", 2),
    "nfl.com": ("NFL", 2),
    "mlb.com": ("MLB", 2),
    "nhl.com": ("NHL", 2),
    "theathletic.com": ("The Athletic", 2),
    "yahoo.com": ("Yahoo News", 3),
    "news.yahoo.com": ("Yahoo News", 3),
    "sports.yahoo.com": ("Yahoo Sports", 3),
    "msn.com": ("MSN News", 3),
    "aol.com": ("AOL", 3),
}

# Publisher labels returned by Google News RSS ("Headline - The Guardian").
PUBLISHER_DOMAINS: dict[str, str] = {
    "reuters": "reuters.com",
    "associated press": "apnews.com",
    "ap": "apnews.com",
    "ap news": "apnews.com",
    "bbc": "bbc.com",
    "bbc news": "bbc.com",
    "npr": "npr.org",
    "pbs newshour": "pbs.org",
    "pbs": "pbs.org",
    "un news": "news.un.org",
    "united nations news": "news.un.org",
    "voa news": "voanews.com",
    "voice of america": "voanews.com",
    "rfe/rl": "rferl.org",
    "the week": "theweek.com",
    "u.s. news & world report": "usnews.com",
    "u.s. news": "usnews.com",
    "the jerusalem post": "jpost.com",
    "jerusalem post": "jpost.com",
    "the telegraph": "telegraph.co.uk",
    "telegraph": "telegraph.co.uk",
    "al jazeera": "aljazeera.com",
    "aljazeera": "aljazeera.com",
    "pew research center": "pewresearch.org",
    "bloomberg": "bloomberg.com",
    "financial times": "ft.com",
    "the new york times": "nytimes.com",
    "new york times": "nytimes.com",
    "the wall street journal": "wsj.com",
    "wall street journal": "wsj.com",
    "the washington post": "washingtonpost.com",
    "washington post": "washingtonpost.com",
    "the guardian": "theguardian.com",
    "guardian": "theguardian.com",
    "cnn": "cnn.com",
    "nbc news": "nbcnews.com",
    "cbs news": "cbsnews.com",
    "abc news": "abcnews.go.com",
    "usa today": "usatoday.com",
    "los angeles times": "latimes.com",
    "politico": "politico.com",
    "axios": "axios.com",
    "the hill": "thehill.com",
    "sky news": "news.sky.com",
    "france 24": "france24.com",
    "france24": "france24.com",
    "dw": "dw.com",
    "deutsche welle": "dw.com",
    "euronews": "euronews.com",
    "espn": "espn.com",
    "sports illustrated": "si.com",
    "cbs sports": "cbssports.com",
    "the root": "theroot.com",
    "root": "theroot.com",
    "telemundo": "telemundo.com",
    "univision": "univision.com",
    "el país": "elpais.com",
    "el pais": "elpais.com",
    "africanews": "africanews.com",
    "allafrica": "allafrica.com",
    "news24": "news24.com",
    "mail & guardian": "mg.co.za",
    "premium times": "premiumtimesng.com",
    "middle east eye": "middleeasteye.net",
    "arab news": "arabnews.com",
    "haaretz": "haaretz.com",
    "the times of israel": "timesofisrael.com",
    "gulf news": "gulfnews.com",
    "the national": "thenationalnews.com",
    "cnbc": "cnbc.com",
    "time": "time.com",
    "the atlantic": "theatlantic.com",
    "thegrio": "thegrio.com",
    "essence": "essence.com",
    "billboard": "billboard.com",
    "rolling stone": "rollingstone.com",
    "complex": "complex.com",
    "the athletic": "theathletic.com",
    "yahoo news": "news.yahoo.com",
    "yahoo sports": "sports.yahoo.com",
    "sports yahoo": "sports.yahoo.com",
    "the hollywood reporter": "hollywoodreporter.com",
    "hollywood reporter": "hollywoodreporter.com",
    "pitchfork": "pitchfork.com",
    "20 minutos": "20minutos.es",
    "20minutos": "20minutos.es",
    "el mundo": "elmundo.es",
    "lavanguardia": "lavanguardia.com",
    "la vanguardia": "lavanguardia.com",
    "clarín": "clarin.com",
    "clarin": "clarin.com",
}

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def category_config(category: str | None) -> tuple[str, dict[str, object]]:
    """Resolve a free-form category id/alias to a known category.

    An empty/unknown category id on a plain category desk falls back to
    `global`; a free-form custom topic resolves to the proper `custom`
    category instead of being aliased to `global`.
    """
    key = (category or "").strip().lower()
    if not key:
        return DEFAULT_CATEGORY, CATEGORY_CONFIG[DEFAULT_CATEGORY]
    resolved = CATEGORY_ALIASES.get(key, key)
    if resolved not in CATEGORY_CONFIG:
        resolved = CUSTOM_CATEGORY
    return resolved, CATEGORY_CONFIG[resolved]


def region_config(region: str | None, language: str | None, category: str) -> dict[str, str]:
    key = (region or "").strip().lower()
    config = REGION_PRESETS.get(key)
    if config is None:
        config = REGION_PRESETS["wt-wt"]
        region_key = "wt-wt"
    else:
        region_key = key
    if language:
        merged = dict(config)
        merged["language"] = language
        return {**merged, "region": region_key}
    return {**config, "region": region_key}


def google_news_feed(query: str, region: dict[str, str]) -> str:
    """Build a region/language-aware Google News RSS URL."""
    return (
        "https://news.google.com/rss/search?"
        f"q={quote(query)}"
        f"&hl={region['hl']}&gl={region['gl']}&ceid={region['ceid']}"
    )


def bing_news_feed(query: str, region: dict[str, str]) -> str:
    """Region-aware Bing News RSS — a direct-link discovery channel."""
    language = (region.get("language") or "en")[:2].lower()
    country = (region.get("gl") or "US").upper()
    return (
        "https://www.bing.com/news/search?"
        f"q={quote(query)}&format=RSS&setlang={language}&cc={country}&count=50"
    )


def build_query(category: str, config: dict[str, object], custom: str | None) -> str:
    base = str(config.get("query", "top news today"))
    custom = (custom or "").strip()
    if custom and len(custom) >= 3:
        return custom if len(custom) <= 240 else custom[:240]
    return base


def authority_for(domain: str) -> tuple[str, int] | None:
    """Return (display name, tier) for an apex or subdomain authority.

    Used ONLY for nicer display names - never a drop. Unknown domains are not
    silently dropped; they receive tier 4. No domain allow-list, no tier gate.
    """
    host = domain.lower().strip(".")
    if host.startswith("www."):
        host = host[4:]
    if not host:
        return None
    if host in AUTHORITY_DOMAINS:
        return AUTHORITY_DOMAINS[host]
    for candidate, value in AUTHORITY_DOMAINS.items():
        if host.endswith("." + candidate):
            return value
    return (host, 4)
