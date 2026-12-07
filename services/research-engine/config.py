"""Static configuration for the Brand Forge Newsroom research engine.

Defines the 4 Newspapers (Global, Urban, Spanish, Sports), the 20 shared
editorial categories, the 10 Priority Authentic Channels, Tier-2 reputable
domains (including US Hispanic & criminal-justice sources), and URL builders.
"""

from __future__ import annotations

from urllib.parse import quote

SERVICE_NAME = "brand-forge-research-engine"
SERVICE_VERSION = "2.0.0"

DEFAULT_NEWSPAPER = "global"
DEFAULT_CATEGORY = "inmate-news"
CUSTOM_CATEGORY = "custom"
DEFAULT_LIMIT = 10
SEARCH_TIMEOUT_SECONDS = 32.0
FEED_TIMEOUT_SECONDS = 8.0
CACHE_TTL_SECONDS = 600

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

# ---------------------------------------------------------------------------
# 10 Priority Authentic Channels (searched/prioritized first)
# ---------------------------------------------------------------------------

PRIORITY_CHANNEL_DOMAINS: dict[str, str] = {
    "nbcnews.com": "NBC News",
    "nbc.com": "NBC",
    "msn.com": "MSN",
    "hiphopdx.com": "HipHopDX",
    "tmz.com": "TMZ",
    "abcnews.go.com": "ABC News",
    "abcnews.com": "ABC News",
    "abc.com": "ABC",
    "cnn.com": "CNN",
    "cnnespanol.cnn.com": "CNN en Español",
    "thehollywoodgossip.com": "The Hollywood Gossip",
    "hollywoodgossip.com": "The Hollywood Gossip",
    "people.com": "People",
    "peopleenespanol.com": "People en Español",
    "nypost.com": "New York Post",
    "pagesix.com": "Page Six",
}

PRIORITY_SITE_OPERATORS: tuple[str, ...] = (
    "nbcnews.com",
    "msn.com",
    "hiphopdx.com",
    "tmz.com",
    "abcnews.go.com",
    "cnn.com",
    "thehollywoodgossip.com",
    "people.com",
    "nypost.com",
    "pagesix.com",
)

SPANISH_PRIORITY_DOMAINS: dict[str, str] = {
    "telemundo.com": "Telemundo",
    "univision.com": "Univision",
    "cnnespanol.cnn.com": "CNN en Español",
    "peopleenespanol.com": "People en Español",
    "bbc.com": "BBC Mundo",
    "elpais.com": "El País",
    "nbcnews.com": "NBC News Latino",
}

SPANISH_SITE_OPERATORS: tuple[str, ...] = (
    "telemundo.com",
    "univision.com",
    "cnnespanol.cnn.com",
    "peopleenespanol.com",
    "bbc.com",
    "elpais.com",
)

# Direct RSS feeds for priority outlets + Tier-2 US/Hispanic/Legal/Sports desks
PRIORITY_FEEDS: tuple[str, ...] = (
    "https://feeds.nbcnews.com/nbcnews/public/news",
    "https://www.tmz.com/rss.xml",
    "https://nypost.com/feed/",
    "https://pagesix.com/feed/",
    "https://abcnews.go.com/abcnews/topstories",
    "http://rss.cnn.com/rss/cnn_topstories.rss",
    "https://people.com/feed/",
    "https://www.thehollywoodgossip.com/feed/",
)

SPANISH_US_FEEDS: tuple[str, ...] = (
    "https://www.telemundo.com/rss",
    "https://www.univision.com/rss",
    "https://cnnespanol.cnn.com/feed/",
    "https://feeds.bbci.co.uk/mundo/rss.xml",
    "https://www.nbcnews.com/latino/rss",
    "https://peopleenespanol.com/feed/",
    "https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada",
)

TIER2_US_FEEDS: tuple[str, ...] = (
    "https://www.cbsnews.com/latest/rss/us",
    "https://feeds.npr.org/1001/rss.xml",
    "https://www.themarshallproject.org/rss/recent",
    "https://www.usatoday.com/rss/",
    "https://www.cnbc.com/id/100003114/device/rss/rss.html",
    "https://www.espn.com/espn/rss/news",
    "https://www.cbssports.com/rss/headlines/",
    "https://www.billboard.com/feed/",
    "https://www.rollingstone.com/music/music-news/feed/",
    "https://variety.com/feed/",
)

# ---------------------------------------------------------------------------
# 4 Newspapers
# ---------------------------------------------------------------------------

NEWSPAPER_CONFIG: dict[str, dict[str, object]] = {
    "global": {
        "label": "Global Newspaper",
        "region": "us-en",
        "language": "en",
        "context": "US and world news",
        "spanishContext": "",
        "feeds": list(PRIORITY_FEEDS),
    },
    "urban": {
        "label": "Urban Newspaper",
        "region": "us-en",
        "language": "en",
        "context": "urban culture hip hop Black community US",
        "spanishContext": "",
        "feeds": [
            "https://www.theroot.com/rss",
            "https://www.tmz.com/rss.xml",
            "https://pagesix.com/feed/",
            "https://www.billboard.com/feed/",
            "https://feeds.nbcnews.com/nbcnews/public/news",
            "https://nypost.com/feed/",
        ],
    },
    "spanish": {
        "label": "Spanish Newspaper",
        "region": "es-us",
        "language": "es",
        "context": "noticias Estados Unidos hispanos latinos",
        "spanishContext": "noticias en español Estados Unidos",
        "feeds": list(SPANISH_US_FEEDS),
    },
    "sports": {
        "label": "Sports Newspaper",
        "region": "us-en",
        "language": "en",
        "context": "US sports NFL NBA MLB UFC boxing",
        "spanishContext": "",
        "feeds": [
            "https://nypost.com/sports/feed/",
            "https://www.cbssports.com/rss/headlines/",
            "https://sports.yahoo.com/rss/",
            "https://www.espn.com/espn/rss/news",
            "https://www.tmz.com/category/tmzsports/rss.xml",
            "https://feeds.nbcnews.com/nbcnews/public/news",
        ],
    },
}

# ---------------------------------------------------------------------------
# 20 Shared Categories (identical inside every newspaper)
# ---------------------------------------------------------------------------

CATEGORY_CONFIG: dict[str, dict[str, object]] = {
    "celebrity-gossip": {
        "label": "Celebrity Gossip",
        "region": "us-en",
        "language": "en",
        "query": "celebrity OR Hollywood OR relationship OR red carpet",
        "broad_query": "celebrities entertainment star couple",
        "es_query": "celebridades OR famosos OR farándula OR espectáculo",
        "es_broad_query": "famosos artistas entretenimiento Estados Unidos",
        "aliases": ["celebrity", "gossip", "celebrity gossip", "celebs", "farándula"],
        "feeds": [
            "https://www.tmz.com/rss.xml",
            "https://pagesix.com/feed/",
            "https://people.com/feed/",
            "https://www.thehollywoodgossip.com/feed/",
            "https://nypost.com/entertainment/feed/",
        ],
    },
    "fashion-health-fitness": {
        "label": "Fashion, Health and Fitness",
        "region": "us-en",
        "language": "en",
        "query": "fitness OR workout OR nutrition OR health OR fashion",
        "broad_query": "wellness exercise style lifestyle health",
        "es_query": "salud OR fitness OR ejercicio OR bienestar OR moda",
        "es_broad_query": "salud nutrición bienestar Estados Unidos",
        "aliases": ["fashion", "health", "fitness", "health and fitness", "wellness", "workout"],
        "feeds": [
            "https://feeds.nbcnews.com/nbcnews/public/health",
            "https://people.com/health/feed/",
            "https://nypost.com/lifestyle/feed/",
            "https://abcnews.go.com/abcnews/healthheadlines",
        ],
    },
    "inmate-education": {
        "label": "Inmate Education",
        "region": "us-en",
        "language": "en",
        "query": '"prison education" OR "Pell Grant" OR "inmate" college OR reentry job training',
        "broad_query": "prison college GED vocational rehabilitation program US",
        "es_query": '"educación" cárcel OR prisión OR rehabilitación programas Estados Unidos',
        "es_broad_query": "programas educación reinserción prisiones Estados Unidos",
        "aliases": ["inmate education", "prison education", "reentry education", "pell grant"],
        "feeds": [
            "https://www.themarshallproject.org/rss/recent",
            "https://feeds.nbcnews.com/nbcnews/public/news",
            "https://abcnews.go.com/abcnews/usheadlines",
            "https://feeds.npr.org/1013/rss.xml",
        ],
    },
    "politics": {
        "label": "Politics",
        "region": "us-en",
        "language": "en",
        "query": "Congress OR White House OR Senate OR legislation",
        "broad_query": "US government policy bipartisan bill news",
        "es_query": "política Estados Unidos OR Congreso OR Casa Blanca OR leyes",
        "es_broad_query": "gobierno Congreso leyes comunidad hispana Estados Unidos",
        "aliases": ["politics", "government", "congress", "policy", "política"],
        "feeds": [
            "https://feeds.nbcnews.com/nbcnews/public/politics",
            "https://abcnews.go.com/abcnews/politicsheadlines",
            "https://nypost.com/news/feed/",
            "http://rss.cnn.com/rss/cnn_allpolitics.rss",
        ],
    },
    "rags-to-riches": {
        "label": "Rags to Riches",
        "region": "us-en",
        "language": "en",
        "query": '"rags to riches" OR entrepreneur success OR self-made founder OR comeback business',
        "broad_query": "small business success story millionaire overcame odds",
        "es_query": 'emprendedor éxito OR "historia de superación" OR negocio propio Estados Unidos',
        "es_broad_query": "emprendedores hispanos éxito negocio superación",
        "aliases": ["rags to riches", "success story", "comeback", "self made", "entrepreneur"],
        "feeds": [
            "https://people.com/feed/",
            "https://feeds.nbcnews.com/nbcnews/public/news",
            "https://nypost.com/business/feed/",
            "https://www.cnbc.com/id/100003114/device/rss/rss.html",
        ],
    },
    "criminal-law-sentencing": {
        "label": "Criminal Law / Inmate Sentencing Guidelines",
        "region": "us-en",
        "language": "en",
        "query": '"sentencing guidelines" OR "criminal justice reform" OR "First Step Act" OR parole OR clemency',
        "broad_query": "sentencing reform prison law appeals court US",
        "es_query": 'reforma judicial OR sentencias OR libertad condicional OR prisiones Estados Unidos',
        "es_broad_query": "leyes penales justicia sentencias Estados Unidos",
        "aliases": ["criminal law", "sentencing", "sentencing guidelines", "parole", "clemency"],
        "feeds": [
            "https://www.themarshallproject.org/rss/recent",
            "https://feeds.nbcnews.com/nbcnews/public/news",
            "https://abcnews.go.com/abcnews/usheadlines",
            "https://nypost.com/news/feed/",
        ],
    },
    "inmate-news": {
        "label": "Inmate News",
        "region": "us-en",
        "language": "en",
        "query": "prison OR inmates OR corrections OR reentry",
        "broad_query": "US prison reform corrections facility family support",
        "es_query": "prisión OR cárceles OR reclusos OR reinserción Estados Unidos",
        "es_broad_query": "sistema penitenciario familias justicia Estados Unidos",
        "aliases": ["inmate news", "prison news", "corrections", "inmates", "reentry"],
        "feeds": [
            "https://www.themarshallproject.org/rss/recent",
            "https://feeds.nbcnews.com/nbcnews/public/news",
            "https://abcnews.go.com/abcnews/usheadlines",
            "https://nypost.com/news/feed/",
        ],
    },
    "entertainment": {
        "label": "Entertainment",
        "region": "us-en",
        "language": "en",
        "query": "movies OR streaming OR television OR awards OR film",
        "broad_query": "entertainment TV shows box office Hollywood",
        "es_query": "cine OR televisión OR streaming OR entretenimiento Estados Unidos",
        "es_broad_query": "series películas premios televisión latina",
        "aliases": ["entertainment", "movies", "tv", "television", "streaming", "entretenimiento"],
        "feeds": [
            "https://people.com/feed/",
            "https://www.tmz.com/rss.xml",
            "https://pagesix.com/feed/",
            "https://nypost.com/entertainment/feed/",
            "https://abcnews.go.com/abcnews/entertainmentheadlines",
        ],
    },
    "exclusive": {
        "label": "Exclusive",
        "region": "us-en",
        "language": "en",
        "query": "exclusive OR interview OR inside look OR revealed",
        "broad_query": "special report exclusive interview feature US",
        "es_query": "exclusiva OR entrevista OR reportaje especial Estados Unidos",
        "es_broad_query": "entrevista exclusiva historia especial Estados Unidos",
        "aliases": ["exclusive", "exclusives", "special report", "exclusiva"],
        "feeds": [
            "https://www.tmz.com/rss.xml",
            "https://pagesix.com/feed/",
            "https://people.com/feed/",
            "https://nypost.com/feed/",
            "https://feeds.nbcnews.com/nbcnews/public/news",
        ],
    },
    "social-media-travel": {
        "label": "Social Media and Travel",
        "region": "us-en",
        "language": "en",
        "query": '"social media" OR travel OR viral OR destination',
        "broad_query": "US travel destinations viral culture trends",
        "es_query": '"redes sociales" OR viajes OR turismo OR tendencia viral Estados Unidos',
        "es_broad_query": "destinos viajes tendencias redes sociales Estados Unidos",
        "aliases": ["social media", "travel", "social media and travel", "viral", "viajes"],
        "feeds": [
            "https://nypost.com/lifestyle/feed/",
            "https://people.com/travel/feed/",
            "https://feeds.nbcnews.com/nbcnews/public/news",
            "https://abcnews.go.com/abcnews/travelheadlines",
        ],
    },
    "most-expensive": {
        "label": "Most Expensive",
        "region": "us-en",
        "language": "en",
        "query": '"most expensive" OR luxury OR auction OR supercar OR yacht',
        "broad_query": "record auction rare collectible luxury item price",
        "es_query": 'lujo OR subasta OR "más caro" OR mansión OR colección récord',
        "es_broad_query": "subastas lujo autos mansiones récord",
        "aliases": ["most expensive", "luxury", "expensive", "auctions", "lujo"],
        "feeds": [
            "https://nypost.com/lifestyle/feed/",
            "https://pagesix.com/feed/",
            "https://www.tmz.com/rss.xml",
            "https://people.com/feed/",
        ],
    },
    "comics-puzzles-humor": {
        "label": "Comics, Puzzles and Humor",
        "region": "us-en",
        "language": "en",
        "query": "comedy OR humor OR puzzle OR crossword OR comedian",
        "broad_query": "uplifting funny viral humor trivia standup",
        "es_query": "comedia OR humor OR curiosidades OR acertijos positivos",
        "es_broad_query": "humor comedia entretenimiento curiosidades",
        "aliases": ["comics", "puzzles", "humor", "comedy", "trivia", "funny"],
        "feeds": [
            "https://nypost.com/lifestyle/feed/",
            "https://people.com/feed/",
            "https://feeds.nbcnews.com/nbcnews/public/news",
            "https://abcnews.go.com/abcnews/entertainmentheadlines",
        ],
    },
    "horoscopes": {
        "label": "Horoscopes",
        "region": "us-en",
        "language": "en",
        "query": "horoscope OR astrology OR zodiac signs OR forecast",
        "broad_query": "weekly monthly horoscope zodiac signs guide",
        "es_query": "horóscopo OR astrología OR signos zodiacales predicciones",
        "es_broad_query": "horóscopo semanal signos del zodiaco",
        "aliases": ["horoscope", "horoscopes", "astrology", "zodiac", "horóscopo"],
        "feeds": [
            "https://nypost.com/astrology/feed/",
            "https://people.com/lifestyle/feed/",
            "https://www.thehollywoodgossip.com/feed/",
        ],
    },
    "technology": {
        "label": "Technology",
        "region": "us-en",
        "language": "en",
        "query": "technology OR AI OR science OR innovation OR space",
        "broad_query": "tech innovation gadgets science discovery US",
        "es_query": "tecnología OR ciencia OR inteligencia artificial OR innovación",
        "es_broad_query": "avances científicos tecnología Estados Unidos",
        "aliases": ["technology", "tech", "ai", "science", "tecnología"],
        "feeds": [
            "https://feeds.nbcnews.com/nbcnews/public/tech",
            "https://abcnews.go.com/abcnews/technologyheadlines",
            "https://nypost.com/tech/feed/",
            "http://rss.cnn.com/rss/cnn_tech.rss",
        ],
    },
    "mailcall-subscription": {
        "label": "MailCall Subscription Advertisement",
        "region": "us-en",
        "language": "en",
        "query": "prison letters OR inmate family OR mail communication OR reentry support",
        "broad_query": "stay connected incarcerated family prison pen pal support",
        "es_query": "cartas prisión OR familias reclusos OR comunicación familiar apoyo",
        "es_broad_query": "familias apoyo comunicación prisión reinserción",
        "aliases": ["mailcall", "mail call", "subscription", "advertisement", "inmate mail"],
        "feeds": [
            "https://www.themarshallproject.org/rss/recent",
            "https://feeds.nbcnews.com/nbcnews/public/news",
            "https://people.com/feed/",
        ],
    },
    "how-to": {
        "label": "How to",
        "region": "us-en",
        "language": "en",
        "query": '"how to" OR "life skills" OR budgeting OR career advice OR habits',
        "broad_query": "practical guide tips saving credit skills routine",
        "es_query": '"cómo hacer" OR consejos prácticos OR finanzas personales OR hábitos',
        "es_broad_query": "guía práctica habilidades empleo finanzas",
        "aliases": ["how to", "how-to", "guide", "tips", "self improvement", "habits"],
        "feeds": [
            "https://nypost.com/lifestyle/feed/",
            "https://feeds.nbcnews.com/nbcnews/public/news",
            "https://people.com/lifestyle/feed/",
        ],
    },
    "music": {
        "label": "Music",
        "region": "us-en",
        "language": "en",
        "query": '"hip hop" OR album OR music OR concert OR Grammy',
        "broad_query": "music hip hop R&B Latin artist tour billboard",
        "es_query": "música OR álbum OR concierto OR artista latino",
        "es_broad_query": "música urbana latina conciertos artistas",
        "aliases": ["music", "hip hop", "rap", "r&b", "albums", "música"],
        "feeds": [
            "https://www.tmz.com/rss.xml",
            "https://pagesix.com/feed/",
            "https://people.com/music/feed/",
            "https://www.billboard.com/feed/",
            "https://www.rollingstone.com/music/music-news/feed/",
        ],
    },
    "faith-and-hope": {
        "label": "Faith and Hope",
        "region": "us-en",
        "language": "en",
        "query": "faith OR hope OR uplifting OR kindness OR second chances",
        "broad_query": "inspiring community kindness charitable story US",
        "es_query": "fe OR esperanza OR historia inspiradora OR comunidad solidaridad",
        "es_broad_query": "historias superación fe comunidad apoyo",
        "aliases": ["faith", "hope", "faith and hope", "inspirational", "uplifting", "fe"],
        "feeds": [
            "https://people.com/human-interest/feed/",
            "https://feeds.nbcnews.com/nbcnews/public/news",
            "https://abcnews.go.com/abcnews/usheadlines",
        ],
    },
    "real-estate": {
        "label": "Real Estate",
        "region": "us-en",
        "language": "en",
        "query": '"real estate" OR housing OR mansion OR architecture OR homes',
        "broad_query": "housing market homes real estate architecture US",
        "es_query": '"bienes raíces" OR vivienda OR casas OR mercado inmobiliario Estados Unidos',
        "es_broad_query": "casas arquitectura mercado vivienda Estados Unidos",
        "aliases": ["real estate", "property", "housing", "mansions", "homes", "inmobiliaria"],
        "feeds": [
            "https://nypost.com/real-estate/feed/",
            "https://people.com/home/feed/",
            "https://pagesix.com/feed/",
            "https://feeds.nbcnews.com/nbcnews/public/business",
        ],
    },
    "sports": {
        "label": "Sports",
        "region": "us-en",
        "language": "en",
        "query": "NFL OR NBA OR MLB OR boxing OR UFC",
        "broad_query": "US sports football basketball baseball athlete comeback",
        "es_query": "deportes OR NFL OR NBA OR MLB OR fútbol OR boxeo",
        "es_broad_query": "deportes atletas resultados Estados Unidos",
        "aliases": ["sports", "sport", "nfl", "nba", "mlb", "ufc", "boxing", "deportes"],
        "feeds": [
            "https://nypost.com/sports/feed/",
            "https://www.tmz.com/category/tmzsports/rss.xml",
            "https://www.cbssports.com/rss/headlines/",
            "https://www.espn.com/espn/rss/news",
            "https://sports.yahoo.com/rss/",
        ],
    },
    CUSTOM_CATEGORY: {
        "label": "Custom research",
        "region": "us-en",
        "language": "en",
        "query": "top news today",
        "broad_query": "US latest news",
        "es_query": "noticias de hoy Estados Unidos",
        "es_broad_query": "noticias recientes Estados Unidos",
        "aliases": [],
        "feeds": [],
    },
}

CATEGORY_TERMS: dict[str, tuple[str, ...]] = {
    "celebrity-gossip": ("celebrity", "star", "actor", "actress", "singer", "hollywood", "tmz", "page six", "people", "rumor", "couple", "divorce", "wedding", "celebridades", "famosos", "farándula"),
    "fashion-health-fitness": ("fashion", "style", "health", "fitness", "workout", "exercise", "nutrition", "diet", "wellness", "gym", "mental health", "sleep", "salud", "ejercicio", "bienestar", "moda"),
    "inmate-education": ("education", "prison", "inmate", "college", "degree", "ged", "pell", "literacy", "training", "vocational", "program", "reentry", "classroom", "educación", "prisión", "cárcel", "reinserción"),
    "politics": ("politics", "congress", "senate", "house", "president", "policy", "bill", "law", "governor", "election", "white house", "supreme court", "política", "congreso", "casa blanca", "ley"),
    "rags-to-riches": ("success", "entrepreneur", "business", "billion", "million", "comeback", "built", "founded", "startup", "career", "wealth", "overcame", "emprendedor", "éxito", "superación", "negocio"),
    "criminal-law-sentencing": ("sentencing", "sentence", "criminal", "law", "judge", "court", "parole", "clemency", "reform", "justice", "prison", "guideline", "appeal", "sentencia", "justicia", "libertad condicional", "reforma"),
    "inmate-news": ("inmate", "prison", "jail", "corrections", "reentry", "warden", "detainee", "facility", "reform", "justice", "family", "visitation", "prisión", "cárcel", "recluso", "penitenciario"),
    "entertainment": ("movie", "film", "series", "show", "tv", "netflix", "streaming", "award", "oscar", "emmy", "box office", "comedy", "theater", "cine", "película", "televisión", "espectáculo"),
    "exclusive": ("exclusive", "source", "told", "revealed", "interview", "first look", "inside", "confirms", "exclusiva", "entrevista", "reveló"),
    "social-media-travel": ("social media", "tiktok", "instagram", "viral", "trend", "travel", "flight", "destination", "vacation", "park", "city", "redes sociales", "viajes", "turismo", "destino"),
    "most-expensive": ("expensive", "luxury", "million", "auction", "record", "yacht", "supercar", "watch", "penthouse", "diamond", "rare", "lujo", "subasta", "caro", "mansión"),
    "comics-puzzles-humor": ("humor", "funny", "comedy", "joke", "puzzle", "crossword", "trivia", "comic", "laugh", "viral", "comedian", "comedia", "acertijo", "chiste", "curiosidad"),
    "horoscopes": ("horoscope", "zodiac", "astrology", "aries", "taurus", "gemini", "cancer", "leo", "virgo", "libra", "scorpio", "sagittarius", "capricorn", "aquarius", "pisces", "horóscopo", "zodiaco", "astrología"),
    "technology": ("tech", "technology", "ai", "software", "app", "apple", "google", "science", "space", "nasa", "device", "robot", "cyber", "tecnología", "ciencia", "inteligencia artificial", "innovación"),
    "mailcall-subscription": ("mail", "letter", "prison", "inmate", "family", "subscription", "stay connected", "reentry", "support", "cartas", "familia", "comunicación", "prisión"),
    "how-to": ("how to", "guide", "tips", "steps", "habit", "learn", "skill", "budget", "credit", "improve", "routine", "cómo", "guía", "consejos", "hábitos", "finanzas"),
    "music": ("music", "album", "song", "rapper", "hip hop", "hip-hop", "singer", "tour", "concert", "grammy", "billboard", "track", "release", "música", "álbum", "concierto", "canción"),
    "faith-and-hope": ("faith", "hope", "church", "prayer", "inspire", "kindness", "community", "miracle", "charity", "volunteer", "second chance", "grace", "fe", "esperanza", "solidaridad", "inspiración"),
    "real-estate": ("real estate", "home", "house", "mansion", "property", "housing", "mortgage", "apartment", "rent", "architecture", "penthouse", "bienes raíces", "vivienda", "casa", "inmobiliaria"),
    "sports": ("nfl", "nba", "mlb", "nhl", "ufc", "boxing", "football", "basketball", "baseball", "soccer", "athlete", "coach", "championship", "playoff", "game", "deportes", "fútbol", "boxeo", "atleta"),
    "custom": (),
}

QUERY_EXPANSIONS: dict[str, tuple[str, ...]] = {
    "artificial": ("ai",),
    "intelligence": ("ai",),
    "ai": ("artificial", "intelligence"),
    "sports": ("sport", "nfl", "nba", "mlb", "ufc"),
    "technology": ("tech", "software"),
    "health": ("healthcare", "fitness", "wellness"),
    "inmate": ("prison", "corrections", "reentry"),
    "sentencing": ("sentence", "parole", "criminal"),
}

CATEGORY_ALIASES: dict[str, str] = {}
for _category_id, _config in CATEGORY_CONFIG.items():
    CATEGORY_ALIASES[_category_id.replace("-", " ")] = _category_id
    CATEGORY_ALIASES[_category_id] = _category_id
    for _alias in _config["aliases"]:  # type: ignore[union-attr]
        CATEGORY_ALIASES[str(_alias).lower()] = _category_id

# Keep legacy IDs mapped cleanly so old bookmarks/tests degrade gracefully.
CATEGORY_ALIASES.update({
    "global": DEFAULT_CATEGORY,
    "world": DEFAULT_CATEGORY,
    "us-sports": "sports",
    "urban-culture": "music",
    "spanish-latino": "inmate-news",
})

REGION_PRESETS: dict[str, dict[str, str]] = {
    "wt-wt": {"hl": "en-US", "gl": "US", "ceid": "US:en", "language": "en", "label": "United States / Global"},
    "us-en": {"hl": "en-US", "gl": "US", "ceid": "US:en", "language": "en", "label": "United States"},
    "es-us": {"hl": "es-419", "gl": "US", "ceid": "US:es", "language": "es", "label": "US Spanish"},
    "es-es": {"hl": "es-ES", "gl": "ES", "ceid": "ES:es", "language": "es", "label": "Spanish"},
    "uk-en": {"hl": "en-GB", "gl": "GB", "ceid": "GB:en", "language": "en", "label": "United Kingdom"},
}

# Authority registry: tier 1 = requested 10 priority channels + primary wires;
# tier 2 = major US/Hispanic/sports/justice newsrooms; tier 3 = specialist outlets.
AUTHORITY_DOMAINS: dict[str, tuple[str, int]] = {
    "nbcnews.com": ("NBC News", 1),
    "nbc.com": ("NBC", 1),
    "msn.com": ("MSN", 1),
    "hiphopdx.com": ("HipHopDX", 1),
    "tmz.com": ("TMZ", 1),
    "abcnews.go.com": ("ABC News", 1),
    "abcnews.com": ("ABC News", 1),
    "abc.com": ("ABC", 1),
    "cnn.com": ("CNN", 1),
    "cnnespanol.cnn.com": ("CNN en Español", 1),
    "thehollywoodgossip.com": ("The Hollywood Gossip", 1),
    "hollywoodgossip.com": ("The Hollywood Gossip", 1),
    "people.com": ("People", 1),
    "peopleenespanol.com": ("People en Español", 1),
    "nypost.com": ("New York Post", 1),
    "pagesix.com": ("Page Six", 1),
    "reuters.com": ("Reuters", 1),
    "apnews.com": ("Associated Press", 1),
    "npr.org": ("NPR", 2),
    "pbs.org": ("PBS NewsHour", 2),
    "bbc.com": ("BBC News", 2),
    "bbc.co.uk": ("BBC News", 2),
    "themarshallproject.org": ("The Marshall Project", 2),
    "prisonlegalnews.org": ("Prison Legal News", 2),
    "cbsnews.com": ("CBS News", 2),
    "usatoday.com": ("USA Today", 2),
    "telemundo.com": ("Telemundo", 2),
    "univision.com": ("Univision", 2),
    "elpais.com": ("El País", 2),
    "espn.com": ("ESPN", 2),
    "cbssports.com": ("CBS Sports", 2),
    "si.com": ("Sports Illustrated", 2),
    "sports.yahoo.com": ("Yahoo Sports", 2),
    "rollingstone.com": ("Rolling Stone", 2),
    "billboard.com": ("Billboard", 2),
    "complex.com": ("Complex", 2),
    "xxlmag.com": ("XXL", 2),
    "theroot.com": ("The Root", 2),
    "forbes.com": ("Forbes", 3),
    "cnbc.com": ("CNBC", 2),
    "variety.com": ("Variety", 3),
    "hollywoodreporter.com": ("The Hollywood Reporter", 3),
    "theathletic.com": ("The Athletic", 2),
    "latimes.com": ("Los Angeles Times", 2),
    "news.yahoo.com": ("Yahoo News", 3),
    "yahoo.com": ("Yahoo News", 3),
}

PUBLISHER_DOMAINS: dict[str, str] = {
    "nbc news": "nbcnews.com",
    "nbc": "nbcnews.com",
    "msn": "msn.com",
    "msn news": "msn.com",
    "hiphopdx": "hiphopdx.com",
    "tmz": "tmz.com",
    "tmz sports": "tmz.com",
    "abc news": "abcnews.go.com",
    "abc": "abcnews.go.com",
    "cnn": "cnn.com",
    "cnn en español": "cnnespanol.cnn.com",
    "the hollywood gossip": "thehollywoodgossip.com",
    "hollywood gossip": "thehollywoodgossip.com",
    "people": "people.com",
    "people en español": "peopleenespanol.com",
    "new york post": "nypost.com",
    "ny post": "nypost.com",
    "page six": "pagesix.com",
    "reuters": "reuters.com",
    "associated press": "apnews.com",
    "ap": "apnews.com",
    "ap news": "apnews.com",
    "npr": "npr.org",
    "pbs newshour": "pbs.org",
    "bbc": "bbc.com",
    "bbc news": "bbc.com",
    "bbc mundo": "bbc.com",
    "the marshall project": "themarshallproject.org",
    "telemundo": "telemundo.com",
    "univision": "univision.com",
    "el país": "elpais.com",
    "el pais": "elpais.com",
    "espn": "espn.com",
    "cbs sports": "cbssports.com",
    "cbs news": "cbsnews.com",
    "usa today": "usatoday.com",
    "rolling stone": "rollingstone.com",
    "billboard": "billboard.com",
    "complex": "complex.com",
    "the root": "theroot.com",
    "forbes": "forbes.com",
    "cnbc": "cnbc.com",
}


def newspaper_config(newspaper: str | None) -> tuple[str, dict[str, object]]:
    key = (newspaper or "").strip().lower()
    if key in NEWSPAPER_CONFIG:
        return key, NEWSPAPER_CONFIG[key]
    return DEFAULT_NEWSPAPER, NEWSPAPER_CONFIG[DEFAULT_NEWSPAPER]


def category_config(category: str | None) -> tuple[str, dict[str, object]]:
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
        config = REGION_PRESETS["es-us"] if (language or "").lower() == "es" else REGION_PRESETS["us-en"]
        region_key = "es-us" if (language or "").lower() == "es" else "us-en"
    else:
        region_key = key
    if language:
        merged = dict(config)
        merged["language"] = language
        return {**merged, "region": region_key}
    return {**config, "region": region_key}


def google_news_feed(query: str, region: dict[str, str]) -> str:
    return (
        "https://news.google.com/rss/search?"
        f"q={quote(query)}"
        f"&hl={region['hl']}&gl={region['gl']}&ceid={region['ceid']}"
    )


def bing_news_feed(query: str, region: dict[str, str]) -> str:
    language = (region.get("language") or "en")[:2].lower()
    country = (region.get("gl") or "US").upper()
    return (
        "https://www.bing.com/news/search?"
        f"q={quote(query)}&format=RSS&setlang={language}&cc={country}&count=50"
    )


def build_query(
    category: str,
    config: dict[str, object],
    custom: str | None,
    newspaper: str = DEFAULT_NEWSPAPER,
) -> str:
    custom_clean = (custom or "").strip()
    if custom_clean and len(custom_clean) >= 3:
        return custom_clean[:240]
    paper_id, _ = newspaper_config(newspaper)
    if paper_id == "spanish" and config.get("es_query"):
        return str(config["es_query"])[:240]
    return str(config.get("query", "US news today"))[:240]


def build_broad_query(
    category: str,
    config: dict[str, object],
    newspaper: str = DEFAULT_NEWSPAPER,
) -> str:
    paper_id, _ = newspaper_config(newspaper)
    if paper_id == "spanish" and config.get("es_broad_query"):
        return str(config["es_broad_query"])[:240]
    return str(config.get("broad_query") or config.get("query") or "US news")[:240]


def is_priority_domain(domain: str, newspaper: str = DEFAULT_NEWSPAPER) -> bool:
    host = domain.lower().strip(".").removeprefix("www.")
    if not host:
        return False
    pools: tuple[dict[str, str], ...] = (
        (PRIORITY_CHANNEL_DOMAINS, SPANISH_PRIORITY_DOMAINS)
        if newspaper == "spanish"
        else (PRIORITY_CHANNEL_DOMAINS,)
    )
    for pool in pools:
        if host in pool:
            return True
        if any(host.endswith("." + item) for item in pool):
            return True
    return False


def authority_for(domain: str) -> tuple[str, int] | None:
    host = domain.lower().strip(".").removeprefix("www.")
    if not host:
        return None
    if host in AUTHORITY_DOMAINS:
        return AUTHORITY_DOMAINS[host]
    for candidate, value in AUTHORITY_DOMAINS.items():
        if host.endswith("." + candidate):
            return value
    return (host, 4)
