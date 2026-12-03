"""Multi-region news discovery, clustering and credibility verification.

The engine fans out across three independent discovery channels:

1. ``ddgs`` live news search (region-aware, direct publisher URLs).
2. Google News RSS for the same region/language (broad corroboration).
3. A fixed list of reputable outlet RSS feeds.

Only registered authority domains are allowed through. Headlines are then
clustered into stories and a story is returned only when at least two
independent authority domains carry it. Single-source rumours, blogs and
clickbait never reach the Top 5.
"""

from __future__ import annotations

import asyncio
import hashlib
import html
import json
import re
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import parse_qs, parse_qsl, urlencode, urlparse, urlunparse

import feedparser
import httpx
from bs4 import BeautifulSoup
from dateutil import parser as date_parser

from config import (
    AUTHORITY_DOMAINS,
    CACHE_TTL_SECONDS,
    CATEGORY_TERMS,
    DEFAULT_LIMIT,
    FEED_TIMEOUT_SECONDS,
    PUBLISHER_DOMAINS,
    QUERY_EXPANSIONS,
    SEARCH_TIMEOUT_SECONDS,
    TIER_BONUS,
    USER_AGENT,
    authority_for,
    bing_news_feed,
    build_query,
    category_config,
    google_news_feed,
    region_config,
)

try:  # ddgs is the maintained fork of duckduckgo_search.
    from ddgs import DDGS
except Exception:  # pragma: no cover - import is validated at startup
    try:
        from duckduckgo_search import DDGS  # type: ignore[no-redef]
    except Exception:
        DDGS = None  # type: ignore[assignment]


TRACKING_PARAMS = {
    "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
    "gclid", "fbclid", "mc_cid", "mc_eid", "cmpid", "cid", "source",
}

STOPWORDS = {
    "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with", "at",
    "by", "from", "as", "is", "are", "was", "were", "be", "been", "being",
    "this", "that", "these", "those", "after", "before", "over", "under",
    "says", "said", "say", "new", "news", "today", "live", "update", "updates",
    "video", "watch", "breaking", "exclusive", "report", "reports", "amid",
    "into", "about", "its", "it's", "his", "her", "their", "our", "your", "we",
    "they", "he", "she", "you", "i", "not", "no", "but", "than", "then",
    "also", "more", "most", "can", "will", "would", "could", "should", "may",
    "might", "has", "have", "had", "do", "does", "did", "up", "down", "out",
    "off", "first", "last", "one", "two", "three", "how", "why", "what",
    "when", "where", "who", "which", "just", "now", "still", "yet", "very",
}

CLICKBAIT_MARKERS = (
    "you won't believe", "shocking", "gone wrong", "must see", "viral",
    "click here", "watch this", "goes viral", "internet reacts",
    "breaks the internet", "leaves everyone speechless",
)

# Commercial affiliate / betting spam is never editorial news, whatever the
# outlet's authority tier. These patterns are checked on title + summary.
SPAM_MARKERS = (
    "promo code", "bonus code", "earn $", "earn £", "earn €", "best bets",
    "kalshi", "draftkings", "fanduel", "odds, picks", "odds and picks",
    "prediction, pick", "pick, odds", "picks, odds", "odds, spread",
    "sign-up bonus", "signup bonus", "free pick", "winning picks",
    "betting picks", "sportsbook", "casino bonus", "affiliate link",
    "use code", "coupon code", "discount code", "claim your bonus",
)

BAD_IMAGE_MARKERS = (
    "logo", "icon", "sprite", "avatar", "favicon", "placeholder", "tracking",
    "pixel", "advert", "advertisement", "brandmark",
)

_HEADERS = {
    "User-Agent": USER_AGENT,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.8,es;q=0.6,ar;q=0.5",
}

_cache: dict[str, tuple[float, dict[str, Any]]] = {}


@dataclass
class Candidate:
    title: str
    url: str
    domain: str
    source_name: str
    tier: int
    published: datetime | None
    summary: str
    image: str | None
    via: str
    direct: bool
    canonical_title: str
    title_tokens: frozenset[str] = field(default_factory=frozenset)

    def score(self) -> float:
        value = TIER_BONUS.get(self.tier, 2.0)
        value += 3.0 if self.direct else 0.0
        value += 1.0 if self.image else 0.0
        return value


@dataclass
class Cluster:
    candidates: list[Candidate] = field(default_factory=list)

    @property
    def domains(self) -> dict[str, Candidate]:
        """Best candidate per distinct outlet.

        Keyed by the outlet's display name, not the raw host, so `bbc.co.uk` and
        `bbc.com` (or `feeds.npr.org` and `npr.org`) can never masquerade as two
        independent confirmations of the same story.
        """
        best: dict[str, Candidate] = {}
        for candidate in self.candidates:
            key = (candidate.source_name or candidate.domain).strip().lower()
            existing = best.get(key)
            if existing is None or candidate.score() > existing.score() or (
                candidate.direct and not existing.direct
            ):
                best[key] = candidate
        return best

    def add(self, candidate: Candidate) -> None:
        if any(item is candidate for item in self.candidates):
            return
        self.candidates.append(candidate)


# ---------------------------------------------------------------------------
# Normalisation helpers
# ---------------------------------------------------------------------------


def clean_text(value: str | None, limit: int = 1200) -> str:
    if not value:
        return ""
    text = BeautifulSoup(html.unescape(value), "html.parser").get_text(" ", strip=True)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit]


def domain_of(url: str) -> str:
    try:
        host = (urlparse(url).hostname or "").lower().strip(".")
    except Exception:
        return ""
    if host.startswith("www."):
        host = host[4:]
    return host


def canonical_url(value: str) -> str:
    try:
        parsed = urlparse(value)
    except Exception:
        return ""
    if parsed.scheme not in ("http", "https"):
        return ""
    query = [(key, val) for key, val in parse_qsl(parsed.query, keep_blank_values=True) if key.lower() not in TRACKING_PARAMS]
    path = parsed.path.rstrip("/") or "/"
    return urlunparse((parsed.scheme, parsed.netloc.lower(), path, "", urlencode(query), ""))


def publisher_suffix(title: str) -> tuple[str, str | None]:
    """Split 'Headline - Publisher' when the suffix is a known publisher."""
    cleaned = clean_text(title, 400)
    if " - " in cleaned:
        head, tail = cleaned.rsplit(" - ", 1)
        domain = PUBLISHER_DOMAINS.get(tail.strip().lower())
        if domain:
            return head.strip(), domain
    return cleaned, None


def title_tokens(title: str) -> frozenset[str]:
    normalised, _ = publisher_suffix(title)
    lowered = normalised.lower().replace("’", "'")
    tokens = re.findall(r"[a-z0-9][a-z0-9'-]+", lowered)
    return frozenset(token for token in tokens if token not in STOPWORDS and len(token) > 1)


def title_is_clickbait(title: str) -> bool:
    lowered = title.lower()
    if any(marker in lowered for marker in CLICKBAIT_MARKERS):
        return True
    # ALL CAPS shouting headlines, or an excessive question/exclamation stack.
    letters = [char for char in title if char.isalpha()]
    if len(letters) >= 18 and sum(1 for char in letters if char.isupper()) / len(letters) > 0.85:
        return True
    return title.count("!") >= 3 or title.count("?") >= 3


def title_is_spam(title: str, summary: str = "") -> bool:
    haystack = f"{title} {summary}".lower()
    if any(marker in haystack for marker in SPAM_MARKERS):
        return True
    # Betting/odds editorial copy: a pick or prediction paired with gambling
    # language is affiliate content, not a verified news report.
    has_pick = re.search(r"\b(?:picks?|predictions?)\b", haystack) is not None
    has_betting = re.search(r"\b(?:odds?|spreads?|betting|sportsbook|best bets|expert)\b", haystack) is not None
    if has_pick and has_betting:
        return True
    return re.search(r"\b(?:nfl|nba|mlb|nhl|week\s+\d+)\b[^.]{0,60}\bpicks?\b", haystack) is not None


def parse_date(value: Any) -> datetime | None:
    if value is None:
        return None
    parsed: datetime | None = None
    if isinstance(value, time.struct_time):
        try:
            parsed = datetime(*value[:6], tzinfo=timezone.utc)
        except Exception:
            parsed = None
    elif isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str) and value.strip():
        try:
            parsed = date_parser.parse(value.strip())
        except (ValueError, OverflowError):
            parsed = None
    if parsed is None:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def iso(value: datetime | None) -> str | None:
    return value.isoformat().replace("+00:00", "Z") if value else None


def hours_old(value: datetime | None) -> float:
    if value is None:
        return 24.0
    return max(0.0, (datetime.now(timezone.utc) - value).total_seconds() / 3600.0)


def make_candidate(
    *,
    title: str,
    url: str,
    summary: str,
    image: str | None,
    published: datetime | None,
    via: str,
    source_name: str = "",
    publisher_domain: str | None = None,
    direct: bool | None = None,
) -> Candidate | None:
    title = clean_text(title, 300)
    summary_text = clean_text(summary, 900)
    if len(title) < 12 or title_is_clickbait(title) or title_is_spam(title, summary_text):
        return None
    # Google News entries are suffixed with the publisher name.
    stripped_title, suffix_domain = publisher_suffix(title)
    if len(stripped_title) >= 12:
        title = stripped_title
    domain = publisher_domain or suffix_domain or domain_of(url)
    if not domain:
        return None
    authority = authority_for(domain)
    if authority is None:
        return None
    is_direct = direct if direct is not None else domain_of(url) != "news.google.com"
    if not is_direct and not publisher_domain and not suffix_domain:
        return None
    canonical = canonical_url(url)
    if not canonical:
        return None
    if is_direct and domain_of(url) == "news.google.com":
        is_direct = False
    if not is_direct and suffix_domain is None and publisher_domain is None:
        return None
    display_name, tier = authority
    if source_name and source_name.lower() in PUBLISHER_DOMAINS:
        display_name = source_name
    return Candidate(
        title=title,
        url=canonical,
        domain=domain,
        source_name=display_name,
        tier=tier,
        published=published,
        summary=clean_text(summary, 900),
        image=image if image and image.startswith(("http://", "https://")) else None,
        via=via,
        direct=is_direct,
        canonical_title=stripped_title.lower(),
        title_tokens=title_tokens(title),
    )


# ---------------------------------------------------------------------------
# Discovery channels
# ---------------------------------------------------------------------------


def _ddgs_collect(query: str, region: str, max_results: int) -> list[dict[str, Any]]:
    if DDGS is None:
        return []
    rows: list[dict[str, Any]] = []
    try:
        with DDGS(timeout=12) as client:
            results = client.news(
                query,
                region=region or "wt-wt",
                safesearch="moderate",
                timelimit="d",
                max_results=max_results,
            )
            for item in results or []:
                rows.append(dict(item) if not isinstance(item, dict) else item)
    except Exception:
        return rows
    return rows


async def collect_ddgs(query: str, region: str, max_results: int = 40) -> list[Candidate]:
    try:
        rows = await asyncio.wait_for(
            asyncio.to_thread(_ddgs_collect, query, region, max_results),
            timeout=14.0,
        )
    except Exception:
        return []
    candidates: list[Candidate] = []
    for row in rows:
        candidate = make_candidate(
            title=str(row.get("title") or ""),
            url=str(row.get("url") or row.get("href") or ""),
            summary=str(row.get("body") or row.get("summary") or ""),
            image=row.get("image") or row.get("thumbnail"),
            published=parse_date(row.get("date") or row.get("published")),
            via="ddgs",
            source_name=str(row.get("source") or ""),
        )
        if candidate:
            candidates.append(candidate)
    return candidates


async def fetch_feed(client: httpx.AsyncClient, url: str) -> list[dict[str, Any]]:
    try:
        response = await asyncio.wait_for(client.get(url), timeout=FEED_TIMEOUT_SECONDS)
        if response.status_code >= 400:
            return []
        body = response.content
        if len(body) < 80:
            return []
        parsed = feedparser.parse(body)
        return [dict(entry) for entry in parsed.entries[:40]]
    except Exception:
        return []


def _entry_image(entry: dict[str, Any]) -> str | None:
    for key in ("media_content", "media_thumbnail", "enclosures"):
        rows = entry.get(key)
        if isinstance(rows, list):
            for row in rows:
                if not isinstance(row, dict):
                    continue
                candidate = row.get("url") or row.get("href")
                content_type = str(row.get("type") or "")
                if candidate and (not content_type or content_type.startswith("image/")):
                    return str(candidate)
    for key in ("image", "cover_image"):
        value = entry.get(key)
        if isinstance(value, str) and value.startswith("http"):
            return value
        if isinstance(value, dict) and value.get("url"):
            return str(value["url"])
    return None


def _entry_publisher(entry: dict[str, Any], feed_url: str) -> tuple[str, str | None]:
    source = entry.get("source")
    if isinstance(source, dict):
        name = clean_text(source.get("title"), 120)
        href = source.get("href") or source.get("url")
        if href:
            domain = domain_of(str(href))
            if authority_for(domain):
                return name or domain, domain
    domain = domain_of(feed_url)
    authority = authority_for(domain)
    if authority:
        return authority[0], domain
    return "", None


def feed_candidates(entries: list[dict[str, Any]], feed_url: str, via: str) -> list[Candidate]:
    candidates: list[Candidate] = []
    for entry in entries:
        title = str(entry.get("title") or "")
        link = str(entry.get("link") or "")
        summary = str(entry.get("summary") or "")
        publisher_name, publisher_domain = _entry_publisher(entry, feed_url)
        published = parse_date(
            entry.get("published_parsed")
            or entry.get("updated_parsed")
            or entry.get("published")
            or entry.get("updated")
        )
        candidate = make_candidate(
            title=title,
            url=link,
            summary=summary,
            image=_entry_image(entry),
            published=published,
            via=via,
            source_name=publisher_name,
            publisher_domain=publisher_domain,
            direct=domain_of(link) != "news.google.com",
        )
        if candidate:
            candidates.append(candidate)
    return candidates


async def collect_google_news(client: httpx.AsyncClient, query: str, region: dict[str, str]) -> list[Candidate]:
    url = google_news_feed(query, region)
    entries = await fetch_feed(client, url)
    candidates: list[Candidate] = []
    for entry in entries:
        title = str(entry.get("title") or "")
        summary = str(entry.get("summary") or "")
        publisher_name, publisher_domain = _entry_publisher(entry, url)
        # Google RSS always suffixes the publisher; resolve it when feedparser
        # did not expose a source element.
        stripped, suffix_domain = publisher_suffix(title)
        publisher_domain = publisher_domain or suffix_domain
        if not publisher_domain:
            continue
        published = parse_date(
            entry.get("published_parsed")
            or entry.get("updated_parsed")
            or entry.get("published")
        )
        candidate = make_candidate(
            title=title,
            url=str(entry.get("link") or ""),
            summary=summary,
            image=_entry_image(entry),
            published=published,
            via="google-news",
            source_name=publisher_name,
            publisher_domain=publisher_domain,
            direct=False,
        )
        if candidate:
            candidates.append(candidate)
    return candidates


def _bing_target_url(link: str) -> str | None:
    """Bing RSS wraps publisher links in an apiclick redirect."""
    try:
        target = parse_qs(urlparse(link).query).get("url", [link])[0]
    except Exception:
        return None
    domain = domain_of(target)
    if not domain or domain in ("bing.com", "www.bing.com", "msn.com", "www.msn.com"):
        return None
    return target


async def collect_bing_news(client: httpx.AsyncClient, query: str, region: dict[str, str]) -> list[Candidate]:
    """Direct publisher links for a query — vital for custom research."""
    url = bing_news_feed(query, region)
    entries = await fetch_feed(client, url)
    candidates: list[Candidate] = []
    for entry in entries:
        target = _bing_target_url(str(entry.get("link") or ""))
        if not target:
            continue
        domain = domain_of(target)
        authority = authority_for(domain)
        if authority is None:
            continue
        source = clean_text(str(entry.get("news_source") or ""), 120)
        # "Politico on MSN" is a syndicated copy, not a direct publisher link.
        if " on " in source.lower():
            continue
        published = parse_date(
            entry.get("published_parsed")
            or entry.get("updated_parsed")
            or entry.get("published")
        )
        candidate = make_candidate(
            title=str(entry.get("title") or ""),
            url=target,
            summary=str(entry.get("summary") or ""),
            image=None,  # Bing thumbnails are not publisher imagery.
            published=published,
            via="bing-news",
            source_name=source,
            publisher_domain=domain,
            direct=True,
        )
        if candidate:
            candidates.append(candidate)
    return candidates


async def collect_outlet_feeds(client: httpx.AsyncClient, feeds: list[str]) -> list[Candidate]:
    tasks = [fetch_feed(client, feed) for feed in feeds]
    results = await asyncio.gather(*tasks, return_exceptions=True)
    candidates: list[Candidate] = []
    for feed, entries in zip(feeds, results):
        if isinstance(entries, Exception):
            continue
        candidates.extend(feed_candidates(entries, feed, "outlet-rss"))
    return candidates


# ---------------------------------------------------------------------------
# Clustering, verification and ranking
# ---------------------------------------------------------------------------


def story_similarity(left: frozenset[str], right: frozenset[str]) -> float:
    if len(left) < 3 or len(right) < 3:
        return 0.0
    common = left & right
    if len(common) < 3:
        return 0.0
    containment = len(common) / min(len(left), len(right))
    jaccard = len(common) / len(left | right)
    if containment >= 0.55 or (len(common) >= 4 and jaccard >= 0.20):
        return containment + jaccard
    return 0.0


def dedupe_candidates(candidates: list[Candidate]) -> list[Candidate]:
    seen: dict[str, Candidate] = {}
    for candidate in candidates:
        key = canonical_url(candidate.url)
        if not key:
            continue
        existing = seen.get(key)
        if existing is None or candidate.score() > existing.score():
            seen[key] = candidate
    # Also collapse syndicated copies from the same publisher with the same title.
    deduped: dict[tuple[str, frozenset[str]], Candidate] = {}
    for candidate in seen.values():
        key = (candidate.domain, candidate.title_tokens)
        existing = deduped.get(key)
        if existing is None or candidate.score() > existing.score():
            deduped[key] = candidate
    return list(deduped.values())


def cluster_candidates(candidates: list[Candidate]) -> tuple[list[Cluster], int]:
    clusters: list[Cluster] = []
    merged = 0
    for candidate in sorted(candidates, key=lambda item: (item.tier, -hours_old(item.published))):
        best: Cluster | None = None
        best_score = 0.0
        for cluster in clusters:
            if len(cluster.candidates) >= 8:
                continue
            score = max(
                (
                    story_similarity(candidate.title_tokens, item.title_tokens)
                    for item in cluster.candidates[:5]
                ),
                default=0.0,
            )
            if score > best_score:
                best_score = score
                best = cluster
        if best is not None and best_score > 0.0:
            best.add(candidate)
            merged += 1
        else:
            clusters.append(Cluster([candidate]))
    return clusters, merged


def cluster_recency(cluster: Cluster) -> datetime | None:
    dates = [item.published for item in cluster.candidates if item.published]
    return max(dates) if dates else None


def cluster_relevance(cluster: Cluster, query: str) -> float:
    query_tokens = title_tokens(query)
    if not query_tokens:
        return 0.0
    best = 0.0
    for candidate in cluster.candidates:
        overlap = len(query_tokens & candidate.title_tokens)
        best = max(best, overlap / max(1, len(query_tokens)))
    return min(2.0, best * 2.0)


def relevance_terms(category: str, custom_query: str) -> tuple[str, ...]:
    """Topic phrases used to keep a desk or custom query on-topic."""
    if custom_query.strip():
        base = title_tokens(custom_query)
        terms = set(base)
        for token in base:
            terms.update(QUERY_EXPANSIONS.get(token, ()))
        return tuple(sorted(terms))
    return CATEGORY_TERMS.get(category, ())


def term_present(haystack: str, term: str) -> bool:
    needle = term.lower().strip()
    if not needle:
        return False
    if any(char in needle for char in " .-'"):
        return needle in haystack
    return re.search(rf"(?<![a-z0-9]){re.escape(needle)}(?![a-z0-9])", haystack) is not None


def cluster_matches(cluster: Cluster, terms: tuple[str, ...], min_matches: int = 1) -> bool:
    if not terms:
        return True
    haystack = " ".join(
        f"{item.title} {item.summary}" for item in cluster.candidates[:6]
    ).lower()
    hits = sum(1 for term in terms if term_present(haystack, term))
    return hits >= min(1, min_matches, len(terms))


def days_label(cluster: Cluster) -> str:
    published = cluster_recency(cluster)
    if published is None:
        return "recent"
    hours = hours_old(published)
    if hours < 1:
        return "just now"
    if hours < 24:
        return f"{int(hours)}h ago"
    return f"{int(hours // 24)}d ago"


def build_story(cluster: Cluster, query: str, category: str, region: str) -> dict[str, Any] | None:
    domains = cluster.domains
    if len(domains) < 2:
        return None
    # Two tier-3 aggregators repeating each other is not independent
    # verification. At least one established newsroom or primary source must
    # carry the story.
    if not any(item.tier <= 2 for item in domains.values()):
        return None
    direct = [item for item in cluster.candidates if item.direct]
    if not direct:
        return None
    primary = max(direct, key=lambda item: (item.score(), -hours_old(item.published)))
    if not primary.summary:
        alternative = next(
            (item for item in sorted(cluster.candidates, key=lambda row: -len(row.summary)) if item.summary),
            None,
        )
        if alternative:
            primary = Candidate(
                title=primary.title,
                url=primary.url,
                domain=primary.domain,
                source_name=primary.source_name,
                tier=primary.tier,
                published=primary.published,
                summary=alternative.summary,
                image=primary.image or alternative.image,
                via=primary.via,
                direct=primary.direct,
                canonical_title=primary.canonical_title,
                title_tokens=primary.title_tokens,
            )

    ordered = sorted(domains.values(), key=lambda item: (item.tier, 0 if item.direct else 1))
    sources = [
        {
            "name": item.source_name,
            "domain": item.domain,
            "url": item.url,
            "direct": item.direct,
        }
        for item in ordered[:6]
    ]
    names = [item.source_name for item in ordered]
    badge = "Verified: " + " + ".join(names[:2])
    if len(names) > 2:
        badge += f" +{len(names) - 2}"

    verified = len(domains)
    tier1 = any(item.tier == 1 for item in domains.values())
    confidence = min(0.98, 0.6 + min(verified, 4) * 0.075 + (0.07 if tier1 else 0.0))

    headline = primary.title
    if len(headline) > 180:
        headline = headline[:177].rstrip() + "…"
    summary = primary.summary
    if len(summary) > 620:
        summary = summary[:617].rstrip() + "…"

    published = cluster_recency(cluster)
    image = primary.image or next((item.image for item in cluster.candidates if item.image), None)

    story_id = "story_" + hashlib.sha1(
        (primary.canonical_title + "|" + primary.domain).encode("utf-8")
    ).hexdigest()[:14]

    return {
        "id": story_id,
        "headline": headline,
        "summary": summary,
        "category": category,
        "region": region,
        "sourceName": primary.source_name,
        "sourceUrl": primary.url,
        "imageUrl": image,
        "publishedAt": iso(published),
        "publishedLabel": days_label(cluster),
        "verification": {
            "verified": True,
            "sourceCount": verified,
            "badge": badge,
            "confidence": round(confidence, 2),
            "sources": sources,
        },
        "score": round(
            10.0
            + min(verified, 4) * 2.4
            + TIER_BONUS.get(primary.tier, 2.0)
            + max(0.0, 5.0 - hours_old(published) / 12.0)
            + (1.5 if image else 0.0)
            + cluster_relevance(cluster, query),
            3,
        ),
    }


FLAGSHIP_OUTLETS = {
    "Reuters",
    "Associated Press",
    "BBC News",
    "Al Jazeera",
    "The New York Times",
    "Bloomberg",
    "France 24",
    "ESPN",
}


def build_single_source_story(
    cluster: Cluster, query: str, category: str, region: str
) -> dict[str, Any] | None:
    """Honest single-source backfill used whenever a request is short."""
    candidates = [
        item
        for item in cluster.candidates
        if item.direct
        and item.tier <= 2
        and item.summary
        and not title_is_spam(item.title, item.summary)
    ]
    if not candidates:
        return None
    primary = max(
        candidates,
        key=lambda item: (
            item.source_name in FLAGSHIP_OUTLETS,
            item.score(),
            -hours_old(item.published),
        ),
    )
    return build_single_source_from_candidate(primary, cluster, query, category, region)


def build_single_source_from_candidate(
    primary: Candidate,
    cluster: Cluster,
    query: str,
    category: str,
    region: str,
) -> dict[str, Any]:
    """Build one explicitly badged unverified story from a direct feed article."""
    published = primary.published or cluster_recency(cluster)
    published_label = days_label(cluster)
    headline = primary.title[:177].rstrip() + "…" if len(primary.title) > 180 else primary.title
    summary = primary.summary[:617].rstrip() + "…" if len(primary.summary) > 620 else primary.summary
    story_id = "story_" + hashlib.sha1(
        (primary.canonical_title + "|" + primary.domain + "|single").encode("utf-8")
    ).hexdigest()[:14]
    return {
        "id": story_id,
        "headline": headline,
        "summary": summary,
        "category": category,
        "region": region,
        "sourceName": primary.source_name,
        "sourceUrl": primary.url,
        "imageUrl": primary.image or next((item.image for item in cluster.candidates if item.image), None),
        "publishedAt": iso(published),
        "publishedLabel": published_label,
        "verification": {
            "verified": False,
            "sourceCount": 1,
            "badge": f"Single Source / Unverified: {primary.source_name} · {published_label}",
            "confidence": 0.55,
            "sources": [{
                "name": primary.source_name,
                "domain": primary.domain,
                "url": primary.url,
                "direct": True,
            }],
        },
        "score": round(
            6.0 + TIER_BONUS.get(primary.tier, 2.0)
            + max(0.0, 4.0 - hours_old(published) / 18.0)
            + cluster_relevance(cluster, query),
            3,
        ),
        "fallback": True,
    }


async def _run_search(
    *,
    query: str,
    category: str,
    region: str,
    language: str,
    limit: int,
) -> dict[str, Any]:
    category_id, config = category_config(category)
    region_info = region_config(region, language, category_id)
    resolved_region = region_info["region"]
    resolved_language = region_info["language"]
    resolved_query = build_query(category_id, config, query)
    feeds = [str(item) for item in config["feeds"]]  # type: ignore[index]

    async with httpx.AsyncClient(
        timeout=httpx.Timeout(FEED_TIMEOUT_SECONDS, connect=4.0),
        headers=_HEADERS,
        follow_redirects=True,
    ) as client:
        google_queries = [resolved_query]
        # High-count requests need a wider net after clustering and strict
        # verification discard most candidates.
        if limit > 5:
            google_queries.extend([f"{resolved_query} latest", f"{resolved_query} today"])
        tasks: list[Any] = [
            collect_ddgs(resolved_query, resolved_region, max(40, limit * 6)),
            collect_bing_news(client, resolved_query, region_info),
            collect_outlet_feeds(client, feeds),
        ]
        tasks.extend(collect_google_news(client, item, region_info) for item in google_queries)
        results = await asyncio.gather(*tasks, return_exceptions=True)

    batches: list[list[Candidate]] = []
    for result in results:
        if isinstance(result, Exception):
            continue
        batches.append(result)

    collected = [candidate for batch in batches for candidate in batch]
    candidates = dedupe_candidates(collected)
    candidates = [
        candidate
        for candidate in candidates
        if candidate.published is None or hours_old(candidate.published) <= 96
    ]
    clusters, merged = cluster_candidates(candidates)
    terms = relevance_terms(category_id, query)
    # A single word from a custom query is too weak; require a second signal
    # so unrelated wire stories cannot slip through broad synonym expansion.
    min_matches = 2 if query.strip() else 1
    on_topic = [
        cluster for cluster in clusters if cluster_matches(cluster, terms, min_matches)
    ]
    off_topic = len(clusters) - len(on_topic)

    single_source = 0
    stories: list[dict[str, Any]] = []
    for cluster in on_topic:
        story = build_story(cluster, resolved_query, category_id, resolved_region)
        if story is None:
            single_source += 1
            continue
        stories.append(story)

    stories.sort(key=lambda item: item["score"], reverse=True)
    verified_count = len(stories)

    backfilled = 0
    if len(stories) < limit:
        seen_titles = {re.sub(r"\W+", "", item["headline"].lower())[:80] for item in stories}
        seen_urls = {item["sourceUrl"] for item in stories}
        ranked_clusters = sorted(on_topic, key=lambda cluster: -(max(
            (item.published.timestamp() if item.published else 0.0)
            for item in cluster.candidates
        ) if cluster.candidates else 0.0))

        def add_fallback(story: dict[str, Any] | None) -> bool:
            if not story or len(stories) >= limit:
                return False
            title_key = re.sub(r"\W+", "", story["headline"].lower())[:80]
            if title_key in seen_titles or story["sourceUrl"] in seen_urls:
                return False
            seen_titles.add(title_key)
            seen_urls.add(story["sourceUrl"])
            stories.append(story)
            return True

        for cluster in ranked_clusters:
            if len(stories) >= limit:
                break
            if add_fallback(build_single_source_story(cluster, resolved_query, category_id, resolved_region)):
                backfilled += 1

        # A topic may have more direct feed articles than cross-verified
        # clusters. Fill any remaining slots from those same Google News, Bing
        # News, outlet-RSS and ddgs channels, always badged as unverified.
        if len(stories) < limit:
            fresh_candidates = [
                item for item in candidates
                if item.direct
                and item.summary
                and (item.published is None or hours_old(item.published) <= 96)
                and not title_is_spam(item.title, item.summary)
            ]
            fresh_candidates.sort(
                key=lambda item: (
                    item.published.timestamp() if item.published else 0.0,
                    item.score(),
                ),
                reverse=True,
            )
            for candidate in fresh_candidates:
                if len(stories) >= limit:
                    break
                haystack = f"{candidate.title} {candidate.summary}".lower()
                hits = sum(1 for term in terms if term_present(haystack, term))
                if terms and hits < min_matches:
                    continue
                if add_fallback(
                    build_single_source_from_candidate(
                        candidate, Cluster([candidate]), resolved_query, category_id, resolved_region
                    )
                ):
                    backfilled += 1

    # Cross-verified reporting always precedes explicitly badged single-source fills.
    stories.sort(key=lambda item: (1 if item.get("fallback") else 0, -item["score"]))
    stories = stories[:limit]
    for index, story in enumerate(stories, start=1):
        story["rank"] = index

    now = datetime.now(timezone.utc)
    note = None
    if not stories:
        note = (
            "No story cleared the two-independent-reputable-outlet verification bar "
            "for this query. Try a broader category or a custom search."
        )
    elif backfilled:
        note = (
            f"{verified_count} cross-verified story(ies) plus {backfilled} Single Source / "
            "Unverified story(ies) were included to reach your requested count. Every fill is "
            "badged with its outlet and age — none is independently corroborated."
        )
    elif len(stories) < limit:
        note = (
            f"Only {len(stories)} story(ies) cleared the independent-source threshold right now. "
            "No unverified filler was invented."
        )

    return {
        "engine": "research-engine",
        "generatedAt": iso(now),
        "category": category_id,
        "categoryLabel": str(config["label"]),
        "region": resolved_region,
        "regionLabel": region_info.get("label", resolved_region),
        "language": resolved_language,
        "query": resolved_query,
        "stories": stories,
        "stats": {
            "candidates": len(candidates),
            "clusters": len(clusters),
            "offTopicDropped": off_topic,
            "verifiedStories": verified_count,
            "singleSourceDropped": single_source,
            "backfilled": backfilled,
            "mergedDuplicates": merged,
            "authorityDomains": len(AUTHORITY_DOMAINS),
            "feeds": 2 + 2 + len(feeds),
        },
        "note": note,
        "disclaimer": (
            "Cross-outlet corroboration is an editorial signal, not a legal or "
            "scientific fact-check. Always read the linked original reporting."
        ),
    }


async def run_search(
    *,
    query: str | None,
    category: str,
    region: str | None,
    language: str | None,
    limit: int = DEFAULT_LIMIT,
    fresh: bool = False,
) -> dict[str, Any]:
    category_id, _ = category_config(category)
    region_info = region_config(region, language, category_id)
    key = json.dumps(
        {
            "q": (query or "").strip().lower()[:240],
            "c": category_id,
            "r": region_info["region"],
            "l": region_info["language"],
            "n": limit,
        },
        sort_keys=True,
    )
    now = time.monotonic()
    if not fresh:
        cached = _cache.get(key)
        if cached and now - cached[0] < CACHE_TTL_SECONDS:
            return cached[1]
    try:
        result = await asyncio.wait_for(
            _run_search(
                query=query or "",
                category=category_id,
                region=region_info["region"],
                language=region_info["language"],
                limit=max(1, min(limit, 25)),
            ),
            timeout=max(SEARCH_TIMEOUT_SECONDS, min(70.0, 20.0 + limit * 1.5)),
        )
    except asyncio.TimeoutError:
        previous = _cache.get(key)
        if previous:
            return {**previous[1], "stale": True, "note": "Live search timed out; showing the last verified cache."}
        raise TimeoutError("The news search timed out before verification completed.")
    _cache[key] = (now, result)
    if len(_cache) > 80:
        oldest = sorted(_cache.items(), key=lambda item: item[1][0])[:20]
        for old_key, _ in oldest:
            _cache.pop(old_key, None)
    return result


def cache_size() -> int:
    return len(_cache)
