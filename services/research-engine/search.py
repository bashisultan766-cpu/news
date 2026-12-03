"""Live internet news discovery — a direct two-step research pipeline.

Step 1 (handled upstream in ``src/server/news/chat.ts``): an LLM refines the
user's message into a clean topic query, exact ``count`` and ``timeframe``.
Step 2 (this module): the clean query fans out across three independent live
channels —

1. Google News RSS,
2. Bing News RSS,
3. DuckDuckGo News —

with **progressive time expansion**. The freshest stories (minutes/hours ago,
up to 48h) are gathered first; if fewer than ``limit`` stories are found the
search window automatically expands to 7d (1 week) and 30d (1 month), and
finally to no time limit, until ``limit`` genuine relevant stories are
collected. There is no domain allow-list, no tier gate and no
two-independent-outlet verification bar: every matching real news link is
returned, including single-source articles. Results are sorted newest-first
with exact relative ages (``5m ago``, ``2h ago``, ``3d ago``).
"""

from __future__ import annotations

import asyncio
import hashlib
import html
import json
import re
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
from urllib.parse import parse_qs, parse_qsl, urlencode, urlparse, urlunparse

import feedparser
import httpx
from bs4 import BeautifulSoup
from dateutil import parser as date_parser

from config import (
    CACHE_TTL_SECONDS,
    CATEGORY_TERMS,
    DEFAULT_LIMIT,
    FEED_TIMEOUT_SECONDS,
    PUBLISHER_DOMAINS,
    QUERY_EXPANSIONS,
    SEARCH_TIMEOUT_SECONDS,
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
    # command verbs / request filler are never topic terms
    "give", "show", "get", "find", "fetch", "research", "pull", "send", "search",
    "read", "list", "share", "provide", "display", "tell", "please", "latest",
    "me", "us", "some",
    "current", "recent", "top", "headlines", "story", "stories",
}

# Supported timeframe values shared with the LLM planner.
TIMEFRAMES = ("1h", "24h", "7d", "30d", "any")

# Progressive time expansion: freshest-first window ladder in hours.
# Fresh stories (minutes/hours ago, up to 48h) first, then 7d, then 30d,
# and finally no time limit at all — never a hard cutoff.
PROGRESSIVE_WINDOWS_HOURS: tuple[float | None, ...] = (
    48.0,            # fresh: minutes/hours ago, up to 48h
    24.0 * 7,        # expand to 1 week
    24.0 * 30,       # expand to 1 month
    None,            # no time limit
)

_TIMEFRAME_HOURS: dict[str, float] = {
    "1h": 1.0,
    "24h": 24.0,
    "7d": 24.0 * 7,
    "30d": 24.0 * 30,
}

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
    published: datetime | None
    summary: str
    image: str | None
    via: str
    canonical_title: str
    title_tokens: frozenset[str] = field(default_factory=frozenset)

    def score(self) -> float:
        """Recency score only — ordering is newest-first, no tier weighting."""
        return max(0.0, 48.0 - hours_old(self.published)) / 48.0


@dataclass
class Cluster:
    candidates: list[Candidate] = field(default_factory=list)

    @property
    def domains(self) -> dict[str, Candidate]:
        """Best candidate per distinct outlet (keyed by display name)."""
        best: dict[str, Candidate] = {}
        for candidate in self.candidates:
            key = (candidate.source_name or candidate.domain).strip().lower()
            existing = best.get(key)
            if existing is None or candidate.score() > existing.score():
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


def relative_age_label(value: datetime | None) -> str:
    """Exact relative age: ``5m ago``, ``2h ago``, ``3d ago``."""
    if value is None:
        return "recent"
    seconds = max(0.0, (datetime.now(timezone.utc) - value).total_seconds())
    if seconds < 60:
        return f"{int(seconds)}s ago"
    minutes = seconds / 60.0
    if minutes < 60:
        return f"{int(minutes)}m ago"
    hours = minutes / 60.0
    if hours < 24:
        return f"{int(hours)}h ago"
    return f"{int(hours // 24)}d ago"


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
) -> Candidate | None:
    """Accept every genuine article link; only reject unusable rows.

    No domain allow-list, no reputation tier gate, no single-source drop and
    no clickbait/spam rejection — the story is kept exactly as the live
    source published it.
    """
    title = clean_text(title, 300)
    if len(title.strip()) < 3:
        return None
    # Google News entries are suffixed with the publisher name.
    stripped_title, suffix_domain = publisher_suffix(title)
    if len(stripped_title.strip()) >= 3:
        title = stripped_title
    domain = publisher_domain or suffix_domain or domain_of(url)
    canonical = canonical_url(url)
    if not canonical:
        return None
    # A source with no resolvable domain still carries a real link; attribute
    # it honestly by host rather than dropping the story.
    domain = (domain or domain_of(canonical) or canonical.split("//", 1)[-1].split("/", 1)[0]).lower()
    display_name = source_name.strip() or _display_name(domain, publisher_domain or suffix_domain)
    return Candidate(
        title=title,
        url=canonical,
        domain=domain,
        source_name=display_name,
        published=published,
        summary=clean_text(summary, 900),
        image=image if image and image.startswith(("http://", "https://")) else None,
        via=via,
        canonical_title=stripped_title.lower(),
        title_tokens=title_tokens(title),
    )


def _display_name(domain: str, publisher_hint: str | None) -> str:
    """Human display name for a source host; never drops the source."""
    authority = authority_for(domain)
    if authority:
        return authority[0]
    if publisher_hint:
        return publisher_hint
    host = domain.lower().removeprefix("www.")
    label = host.split(".")[0] if host else domain
    return label.title() or domain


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
                max_results=max_results,
            )
            for item in results or []:
                rows.append(dict(item) if not isinstance(item, dict) else item)
    except Exception:
        return rows
    return rows


async def collect_ddgs(query: str, region: str, max_results: int = 40) -> list[Candidate]:
    """DuckDuckGo News. No artificial recency cutoff; ordering is newest-first."""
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
            return name or _display_name(domain, None), domain or None
        if name:
            return name, None
    domain = domain_of(feed_url)
    authority = authority_for(domain)
    return (authority[0] if authority else _display_name(domain, None)), domain or None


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
        )
        if candidate:
            candidates.append(candidate)
    return candidates


async def collect_google_news(client: httpx.AsyncClient, query: str, region: dict[str, str]) -> list[Candidate]:
    """Google News RSS. No `when:` hard cutoff — progressive expansion handles recency."""
    url = google_news_feed(query, region)
    entries = await fetch_feed(client, url)
    candidates: list[Candidate] = []
    for entry in entries:
        title = str(entry.get("title") or "")
        summary = str(entry.get("summary") or "")
        publisher_name, publisher_domain = _entry_publisher(entry, url)
        # Google RSS always suffixes the publisher; resolve it when feedparser
        # did not expose a source element. Publisher-less entries are kept.
        stripped, suffix_domain = publisher_suffix(title)
        publisher_domain = publisher_domain or suffix_domain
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
    if not target.startswith(("http://", "https://")):
        return None
    return target


async def collect_bing_news(client: httpx.AsyncClient, query: str, region: dict[str, str]) -> list[Candidate]:
    """Bing News RSS. No domain allow-list, no syndication drop, no tier gate."""
    url = bing_news_feed(query, region)
    entries = await fetch_feed(client, url)
    candidates: list[Candidate] = []
    for entry in entries:
        raw_link = str(entry.get("link") or "")
        target = _bing_target_url(raw_link) or (raw_link if raw_link.startswith(("http://", "https://")) else None)
        if not target:
            continue
        domain = domain_of(target)
        source = clean_text(str(entry.get("news_source") or ""), 120)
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
            publisher_domain=domain or None,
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
# Deduplication, clustering and topical relevance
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
    for candidate in sorted(candidates, key=lambda item: -hours_old(item.published)):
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
    return hits >= min_matches


def days_label(cluster: Cluster) -> str:
    return relative_age_label(cluster_recency(cluster))


# ---------------------------------------------------------------------------
# Story building
# ---------------------------------------------------------------------------


def build_story(cluster: Cluster, query: str, category: str, region: str) -> dict[str, Any] | None:
    """One genuine real-world story. No verification bar, no source minimum."""
    if not cluster.candidates:
        return None
    published = cluster_recency(cluster)
    domains = cluster.domains
    ordered = sorted(domains.values(), key=lambda item: -(item.published.timestamp() if item.published else 0.0))
    if not ordered:
        return None
    primary = ordered[0]
    # Prefer a candidate with a summary and an image while keeping the newest.
    if not primary.summary:
        with_summary = next((item for item in ordered if item.summary), None)
        if with_summary:
            primary = with_summary

    sources = [
        {
            "name": item.source_name,
            "domain": item.domain,
            "url": item.url,
        }
        for item in ordered[:6]
    ]
    source_count = len(domains)
    published_label = relative_age_label(published)

    headline = primary.title
    if len(headline) > 180:
        headline = headline[:177].rstrip() + "…"
    summary = primary.summary
    if len(summary) > 620:
        summary = summary[:617].rstrip() + "…"

    image = primary.image or next((item.image for item in cluster.candidates if item.image), None)

    story_id = "story_" + hashlib.sha1(
        (primary.canonical_title + "|" + primary.domain).encode("utf-8")
    ).hexdigest()[:14]

    badge = primary.source_name
    if source_count > 1:
        badge += f" + {source_count - 1} more"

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
        "publishedLabel": published_label,
        "verification": {
            "verified": source_count >= 2,
            "sourceCount": source_count,
            "badge": badge,
            "confidence": 1.0,
            "sources": sources,
        },
        "score": round(
            max(0.0, 5.0 - hours_old(published) / 12.0)
            + cluster_relevance(cluster, query),
            3,
        ),
    }


def _newest_key(story: dict[str, Any]) -> float:
    raw = story.get("publishedAt")
    if not raw:
        return float("-inf")
    parsed = parse_date(raw)
    return parsed.timestamp() if parsed else float("-inf")


def _sort_newest_first(stories: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(stories, key=_newest_key, reverse=True)


def _window_ladder(timeframe: str | None) -> list[float | None]:
    """Progressive time expansion ordered freshest-first.

    Starts at the requested ``timeframe`` (when stricter than 48h), then the
    standard fresh-48h round, 7d, 30d and finally no time limit at all.
    """
    tf = (timeframe or "any").strip().lower()
    first = _TIMEFRAME_HOURS.get(tf)
    ladder: list[float | None] = []
    if first is not None:
        ladder.append(first)
    for hours in PROGRESSIVE_WINDOWS_HOURS:
        if hours is None:
            continue
        if first is not None and hours <= first:
            continue
        if hours not in ladder:
            ladder.append(hours)
    # Fresh-first ordering: 1h before 48h before 7d before 30d.
    ladder.sort(key=lambda hours: (hours is None, hours if hours is not None else 0.0))
    ladder.append(None)  # always end with no hard cutoff
    return ladder


def _within_window(candidate: Candidate, window_hours: float | None) -> bool:
    if window_hours is None:
        return True
    if candidate.published is None:
        # Undated articles only enter once the window has fully expanded.
        return False
    return hours_old(candidate.published) <= window_hours


# ---------------------------------------------------------------------------
# Main pipeline
# ---------------------------------------------------------------------------


async def _run_search(
    *,
    query: str,
    category: str,
    region: str,
    language: str,
    limit: int,
    mode: str | None = None,
    sub_queries: list[str] | None = None,
    exclude_urls: list[str] | None = None,
    timeframe: str | None = None,
) -> dict[str, Any]:
    category_id, config = category_config(category)
    region_info = region_config(region, language, category_id)
    resolved_region = region_info["region"]
    resolved_language = region_info["language"]
    resolved_query = build_query(category_id, config, query)

    # `mode`: "category_desk" = full category feed merge (no custom query);
    # anything else = custom topic search. Static category feeds are merged
    # ONLY in category_desk mode so a topic search is never polluted with
    # unrelated general World RSS.
    resolved_mode = (mode or "").strip().lower()
    if not resolved_mode:
        resolved_mode = "category_desk" if not query.strip() else "custom"
    merge_static_feeds = resolved_mode == "category_desk"
    feeds = [str(item) for item in config["feeds"]] if merge_static_feeds else []  # type: ignore[index]

    google_queries = [resolved_query]
    # Caller-supplied sub-queries for the active topic (deduped).
    for extra in sub_queries or []:
        extra = extra.strip()
        if extra and extra.lower() != resolved_query.lower() and extra not in google_queries:
            google_queries.append(extra)

    async with httpx.AsyncClient(
        timeout=httpx.Timeout(FEED_TIMEOUT_SECONDS, connect=4.0),
        headers=_HEADERS,
        follow_redirects=True,
    ) as client:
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

    # Exclude stories/sources already shown (multi-turn deduplication).
    excluded = {canonical_url(url) for url in (exclude_urls or []) if canonical_url(url)}
    if excluded:
        candidates = [candidate for candidate in candidates if canonical_url(candidate.url) not in excluded]

    clusters, merged = cluster_candidates(candidates)
    terms = relevance_terms(category_id, query)
    min_matches = 1
    on_topic = [
        cluster for cluster in clusters if cluster_matches(cluster, terms, min_matches)
    ]
    off_topic = len(clusters) - len(on_topic)


    # ------------------------------------------------------------------
    # Progressive time expansion: fresh (<=48h) first, then 7d, then 30d,
    # then no time limit, until `limit` genuine relevant stories are found.
    # ------------------------------------------------------------------
    stories: list[dict[str, Any]] = []
    windows = _window_ladder(timeframe)
    for window in windows:
        pool = [cluster for cluster in on_topic if any(_within_window(item, window) for item in cluster.candidates)]
        # Re-cluster within the fresh window when expanding so merges stay honest.
        candidates_in_window = [item for cluster in pool for item in cluster.candidates if _within_window(item, window)]
        scoped_clusters = cluster_candidates(candidates_in_window)[0] if candidates_in_window else pool
        scoped = [cluster for cluster in scoped_clusters if cluster_matches(cluster, terms, min_matches)]
        built = [
            story
            for story in (build_story(cluster, resolved_query, category_id, resolved_region) for cluster in scoped)
            if story is not None
        ]
        stories = _sort_newest_first(built)
        if len(stories) >= limit:
            break

    stories = _sort_newest_first(stories)[:limit]

    # Never repeat a story/source already shown or duplicated in this run.
    seen_titles: set[str] = set()
    seen_urls: set[str] = set()
    deduped: list[dict[str, Any]] = []
    for story in stories:
        title_key = re.sub(r"\W+", "", story["headline"].lower())[:80]
        if title_key in seen_titles or story["sourceUrl"] in seen_urls:
            continue
        seen_titles.add(title_key)
        seen_urls.add(story["sourceUrl"])
        deduped.append(story)
    stories = _sort_newest_first(deduped)[:limit]

    for index, story in enumerate(stories, start=1):
        story["rank"] = index

    now = datetime.now(timezone.utc)
    note = None
    if not stories:
        note = "No live stories were found for this query right now. Try a broader topic or rephrase it."
    elif len(stories) < limit:
        note = f"Found {len(stories)} live {len(stories) == 1 and 'story' or 'stories'} for this query; nothing was fabricated."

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
            "mergedDuplicates": merged,
            "feeds": 3 + len(feeds),
        },
        "note": note,
    }


async def run_search(
    *,
    query: str | None,
    category: str,
    region: str | None,
    language: str | None,
    limit: int = DEFAULT_LIMIT,
    fresh: bool = False,
    mode: str | None = None,
    sub_queries: list[str] | None = None,
    exclude_urls: list[str] | None = None,
    timeframe: str | None = None,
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
            "m": (mode or "").strip().lower(),
            "t": (timeframe or "any").strip().lower(),
            "s": [item.strip().lower()[:200] for item in (sub_queries or []) if item.strip()][:4],
            "x": sorted({canonical_url(url) for url in (exclude_urls or []) if canonical_url(url)}),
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
                mode=mode,
                sub_queries=sub_queries,
                exclude_urls=exclude_urls,
                timeframe=timeframe,
            ),
            timeout=SEARCH_TIMEOUT_SECONDS,
        )
    except asyncio.TimeoutError:
        previous = _cache.get(key)
        if previous:
            return {**previous[1], "stale": True, "note": "Live search timed out; showing the last cached results."}
        raise TimeoutError("The news search timed out before completing.")
    _cache[key] = (now, result)
    if len(_cache) > 80:
        oldest = sorted(_cache.items(), key=lambda item: item[1][0])[:20]
        for old_key, _ in oldest:
            _cache.pop(old_key, None)
    return result


def cache_size() -> int:
    return len(_cache)
