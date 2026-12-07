"""Live internet news discovery — multi-channel + priority-outlet pipeline.

Channels combined in parallel:
1. Priority Authentic Outlet RSS feeds (NBC, TMZ, NY Post, Page Six, ABC, CNN,
   People, The Hollywood Gossip, HipHopDX + Spanish US / Justice / Sports).
2. Google News RSS (with `googlenewsdecoder` unwrapping encrypted Google links
   into genuine publisher URLs, plus priority-channel `site:` queries).
3. Bing News RSS (direct publisher URLs).
4. DuckDuckGo News (`ddgs`).
5. `agent-reach` Web Search (Exa free semantic search fallback).

Priority channels are ranked ahead of Tier-2 fallback outlets so the 10 core
authentic outlets appear first; when fewer than `limit` stories match, Tier-2
authentic outlets fill the remainder up to `limit` (never fabricating copy).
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

from agent_reach_bridge import agent_reach_web_search
from config import (
    CACHE_TTL_SECONDS,
    CATEGORY_TERMS,
    CUSTOM_CATEGORY,
    DEFAULT_LIMIT,
    DEFAULT_NEWSPAPER,
    FEED_TIMEOUT_SECONDS,
    PRIORITY_SITE_OPERATORS,
    PUBLISHER_DOMAINS,
    QUERY_EXPANSIONS,
    SEARCH_TIMEOUT_SECONDS,
    SPANISH_SITE_OPERATORS,
    TIER2_US_FEEDS,
    USER_AGENT,
    authority_for,
    bing_news_feed,
    build_broad_query,
    build_query,
    category_config,
    google_news_feed,
    is_priority_domain,
    newspaper_config,
    region_config,
)
from scrape import AsyncFetcher as _SCRAPLING_ASYNC_FETCHER, decode_google_news_url

try:
    from ddgs import DDGS
except Exception:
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
    "give", "show", "get", "find", "fetch", "research", "pull", "send", "search",
    "read", "list", "share", "provide", "display", "tell", "please", "latest",
    "me", "us", "some", "current", "recent", "top", "headlines", "story", "stories",
}

TIMEFRAMES = ("1h", "24h", "7d", "30d", "any")

PROGRESSIVE_WINDOWS_HOURS: tuple[float | None, ...] = (
    48.0,
    24.0 * 7,
    24.0 * 30,
    None,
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
    "Accept-Language": "en-US,en;q=0.8,es;q=0.7",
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
    priority: bool = False

    def score(self) -> float:
        recency = max(0.0, 48.0 - hours_old(self.published)) / 48.0
        return recency + (2.0 if self.priority else 0.0)


@dataclass
class Cluster:
    candidates: list[Candidate] = field(default_factory=list)

    @property
    def domains(self) -> dict[str, Candidate]:
        best: dict[str, Candidate] = {}
        for candidate in self.candidates:
            key = (candidate.source_name or candidate.domain).strip().lower()
            existing = best.get(key)
            if existing is None or candidate.score() > existing.score():
                best[key] = candidate
        return best

    @property
    def has_priority(self) -> bool:
        return any(item.priority for item in self.candidates)

    def add(self, candidate: Candidate) -> None:
        if any(item is candidate for item in self.candidates):
            return
        self.candidates.append(candidate)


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
    tokens = re.findall(r"[a-z0-9áéíóúüñ][a-z0-9áéíóúüñ'-]+", lowered)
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


def _display_name(domain: str, publisher_hint: str | None) -> str:
    authority = authority_for(domain)
    if authority:
        return authority[0]
    if publisher_hint:
        return publisher_hint
    host = domain.lower().removeprefix("www.")
    label = host.split(".")[0] if host else domain
    return label.title() or domain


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
    newspaper: str = DEFAULT_NEWSPAPER,
) -> Candidate | None:
    title = clean_text(title, 300)
    if len(title.strip()) < 3:
        return None
    stripped_title, suffix_domain = publisher_suffix(title)
    if len(stripped_title.strip()) >= 3:
        title = stripped_title
    domain = publisher_domain or suffix_domain or domain_of(url)
    canonical = canonical_url(url)
    if not canonical:
        return None
    domain = (domain or domain_of(canonical) or canonical.split("//", 1)[-1].split("/", 1)[0]).lower()
    display_name = source_name.strip() or _display_name(domain, publisher_domain or suffix_domain)
    priority = is_priority_domain(domain, newspaper) or is_priority_domain(canonical, newspaper)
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
        priority=priority,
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
                region=region or "us-en",
                safesearch="moderate",
                max_results=max_results,
            )
            for item in results or []:
                rows.append(dict(item) if not isinstance(item, dict) else item)
    except Exception:
        return rows
    return rows


async def collect_ddgs(
    query: str,
    region: str,
    max_results: int = 40,
    newspaper: str = DEFAULT_NEWSPAPER,
) -> list[Candidate]:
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
            newspaper=newspaper,
        )
        if candidate:
            candidates.append(candidate)
    return candidates


async def collect_agent_reach(
    query: str,
    limit: int = 8,
    newspaper: str = DEFAULT_NEWSPAPER,
) -> list[Candidate]:
    """Use local `agent-reach` (Exa semantic search) as a supplemental web discovery channel."""
    rows = await agent_reach_web_search(query, limit=limit)
    candidates: list[Candidate] = []
    for row in rows:
        url = str(row.get("url") or "")
        if not url.startswith(("http://", "https://")):
            continue
        candidate = make_candidate(
            title=str(row.get("title") or ""),
            url=url,
            summary=str(row.get("text") or ""),
            image=None,
            published=parse_date(row.get("published_at")),
            via="agent-reach",
            source_name=str(row.get("author") or ""),
            newspaper=newspaper,
        )
        if candidate:
            candidates.append(candidate)
    return candidates


async def fetch_feed(client: httpx.AsyncClient, url: str) -> list[dict[str, Any]]:
    body: bytes | None = None
    try_tls_bypass = False
    try:
        response = await asyncio.wait_for(client.get(url), timeout=FEED_TIMEOUT_SECONDS)
        if response.status_code < 400 and len(response.content) >= 80:
            body = response.content
        elif response.status_code in (403, 406, 429):
            try_tls_bypass = True
    except Exception:
        body = None

    if body is None and try_tls_bypass and _SCRAPLING_ASYNC_FETCHER is not None:
        try:
            resp = await asyncio.wait_for(
                _SCRAPLING_ASYNC_FETCHER.get(
                    url,
                    impersonate="chrome",
                    stealthy_headers=True,
                    retries=1,
                    timeout=5.0,
                    follow_redirects=True,
                ),
                timeout=6.0,
            )
            status = getattr(resp, "status", 0)
            raw = getattr(resp, "body", b"") or b""
            if status and status < 400 and len(raw) >= 80:
                body = raw if isinstance(raw, bytes) else str(raw).encode("utf-8", errors="ignore")
        except Exception:
            body = None

    if not body:
        return []
    try:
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
            authority = authority_for(domain)
            canonical_name = authority[0] if authority and authority[1] <= 3 else None
            return canonical_name or name or _display_name(domain, None), domain or None
        if name:
            return name, None
    domain = domain_of(feed_url)
    authority = authority_for(domain)
    return (authority[0] if authority else _display_name(domain, None)), domain or None


def feed_candidates(
    entries: list[dict[str, Any]],
    feed_url: str,
    via: str,
    newspaper: str = DEFAULT_NEWSPAPER,
) -> list[Candidate]:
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
            newspaper=newspaper,
        )
        if candidate:
            candidates.append(candidate)
    return candidates


async def _decode_bounded(urls: list[str]) -> list[str]:
    sem = asyncio.Semaphore(4)

    async def one(u: str) -> str:
        if "news.google.com" not in u:
            return u
        async with sem:
            try:
                return await asyncio.wait_for(decode_google_news_url(u), timeout=4.5)
            except Exception:
                return u

    results = await asyncio.gather(*(one(u) for u in urls), return_exceptions=True)
    return [res if isinstance(res, str) else orig for orig, res in zip(urls, results)]


async def _resolve_story_urls(stories: list[dict[str, Any]], newspaper: str) -> list[dict[str, Any]]:
    """Decode encrypted Google News RSS URLs ONLY for top selected stories."""
    to_decode = [s["sourceUrl"] for s in stories if "news.google.com" in s.get("sourceUrl", "")]
    if not to_decode:
        return stories
    decoded_list = await _decode_bounded(to_decode)
    decoded_map = dict(zip(to_decode, decoded_list))

    for story in stories:
        orig = story.get("sourceUrl", "")
        resolved = decoded_map.get(orig, orig)
        if resolved and resolved != orig and "news.google.com" not in resolved:
            clean_resolved = canonical_url(resolved) or resolved
            story["sourceUrl"] = clean_resolved
            domain = domain_of(clean_resolved)
            is_pri = story.get("priorityChannel") or is_priority_domain(domain, newspaper)
            story["priorityChannel"] = bool(is_pri)
            story["fallback"] = not bool(is_pri)
            for src in story.get("verification", {}).get("sources", []):
                if src.get("url") == orig:
                    src["url"] = clean_resolved
                    src["direct"] = True
                    if domain:
                        src["domain"] = domain
    return stories


async def collect_google_news(
    client: httpx.AsyncClient,
    query: str,
    region: dict[str, str],
    newspaper: str = DEFAULT_NEWSPAPER,
) -> list[Candidate]:
    url = google_news_feed(query, region)
    entries = await fetch_feed(client, url)
    if not entries:
        return []

    candidates: list[Candidate] = []
    for entry in entries[:30]:
        title = str(entry.get("title") or "")
        link = str(entry.get("link") or "")
        summary = str(entry.get("summary") or "")
        publisher_name, publisher_domain = _entry_publisher(entry, url)
        _, suffix_domain = publisher_suffix(title)
        publisher_domain = publisher_domain or suffix_domain
        published = parse_date(
            entry.get("published_parsed")
            or entry.get("updated_parsed")
            or entry.get("published")
        )
        candidate = make_candidate(
            title=title,
            url=link,
            summary=summary,
            image=_entry_image(entry),
            published=published,
            via="google-news",
            source_name=publisher_name,
            publisher_domain=publisher_domain,
            newspaper=newspaper,
        )
        if candidate:
            candidates.append(candidate)
    return candidates


def _bing_target_url(link: str) -> str | None:
    try:
        target = parse_qs(urlparse(link).query).get("url", [link])[0]
    except Exception:
        return None
    if not target.startswith(("http://", "https://")):
        return None
    return target


async def collect_bing_news(
    client: httpx.AsyncClient,
    query: str,
    region: dict[str, str],
    newspaper: str = DEFAULT_NEWSPAPER,
) -> list[Candidate]:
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
            image=None,
            published=published,
            via="bing-news",
            source_name=source,
            publisher_domain=domain or None,
            newspaper=newspaper,
        )
        if candidate:
            candidates.append(candidate)
    return candidates


async def collect_outlet_feeds(
    client: httpx.AsyncClient,
    feeds: list[str],
    newspaper: str = DEFAULT_NEWSPAPER,
) -> list[Candidate]:
    if not feeds:
        return []
    tasks = [fetch_feed(client, feed) for feed in feeds]
    results = await asyncio.gather(*tasks, return_exceptions=True)
    candidates: list[Candidate] = []
    for feed, entries in zip(feeds, results):
        if isinstance(entries, Exception):
            continue
        candidates.extend(feed_candidates(entries, feed, "outlet-rss", newspaper=newspaper))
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
    for candidate in sorted(candidates, key=lambda item: (not item.priority, -hours_old(item.published))):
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


def build_story(
    cluster: Cluster,
    query: str,
    category: str,
    region: str,
    newspaper: str = DEFAULT_NEWSPAPER,
) -> dict[str, Any] | None:
    if not cluster.candidates:
        return None
    published = cluster_recency(cluster)
    domains = cluster.domains
    ordered = sorted(
        domains.values(),
        key=lambda item: (item.priority, item.published.timestamp() if item.published else 0.0),
        reverse=True,
    )
    if not ordered:
        return None
    primary = ordered[0]
    if not primary.summary:
        with_summary = next((item for item in ordered if item.summary), None)
        if with_summary:
            primary = with_summary

    sources = [
        {
            "name": item.source_name,
            "domain": item.domain,
            "url": item.url,
            "direct": "news.google.com" not in item.url,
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

    priority_hit = primary.priority or cluster.has_priority

    return {
        "id": story_id,
        "headline": headline,
        "summary": summary,
        "newspaper": newspaper,
        "category": category,
        "region": region,
        "sourceName": primary.source_name,
        "sourceUrl": primary.url,
        "imageUrl": image,
        "imageSourceCredit": primary.source_name if image else None,
        "publishedAt": iso(published),
        "publishedLabel": published_label,
        "priorityChannel": priority_hit,
        "fallback": not priority_hit,
        "verification": {
            "verified": source_count >= 2,
            "sourceCount": source_count,
            "badge": badge,
            "confidence": 1.0 if priority_hit else 0.75,
            "sources": sources,
        },
        "score": round(
            (3.0 if priority_hit else 0.0)
            + max(0.0, 5.0 - hours_old(published) / 12.0)
            + cluster_relevance(cluster, query),
            3,
        ),
    }


def _story_sort_key(story: dict[str, Any]) -> tuple[int, int, float]:
    priority_flag = 1 if story.get("priorityChannel") else 0
    direct_flag = 0 if "news.google.com" in str(story.get("sourceUrl", "")) else 1
    raw = story.get("publishedAt")
    parsed = parse_date(raw) if raw else None
    ts = parsed.timestamp() if parsed else float("-inf")
    return (priority_flag, direct_flag, ts)


def _sort_priority_then_newest(stories: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(stories, key=_story_sort_key, reverse=True)


def _window_ladder(timeframe: str | None) -> list[float | None]:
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
    ladder.sort(key=lambda hours: (hours is None, hours if hours is not None else 0.0))
    ladder.append(None)
    return ladder


def _within_window(candidate: Candidate, window_hours: float | None) -> bool:
    if window_hours is None:
        return True
    if candidate.published is None:
        return False
    return hours_old(candidate.published) <= window_hours


def _tag_priority(candidates: list[Candidate], newspaper: str) -> list[Candidate]:
    for candidate in candidates:
        candidate.priority = is_priority_domain(candidate.domain, newspaper) or is_priority_domain(candidate.url, newspaper)
    return candidates


def _diversify_stories(stories: list[dict[str, Any]], cap: int, per_outlet: int = 3) -> list[dict[str, Any]]:
    """Select up to `per_outlet` per source first so no single outlet monopolizes all 10 slots."""
    selected: list[dict[str, Any]] = []
    counts: dict[str, int] = {}
    deferred: list[dict[str, Any]] = []
    for story in stories:
        key = str(story.get("sourceName") or "source").strip().lower()
        used = counts.get(key, 0)
        if used < per_outlet:
            selected.append(story)
            counts[key] = used + 1
            if len(selected) >= cap:
                return selected
        else:
            deferred.append(story)
    for story in deferred:
        selected.append(story)
        if len(selected) >= cap:
            break
    return selected


def _select_from_candidates(
    candidates: list[Candidate],
    *,
    terms: tuple[str, ...],
    windows: list[float | None],
    resolved_query: str,
    category_id: str,
    resolved_region: str,
    paper_id: str,
    limit: int,
) -> tuple[list[dict[str, Any]], list[Cluster], list[Cluster], int, int]:
    clusters, merged = cluster_candidates(candidates)
    on_topic = [cluster for cluster in clusters if cluster_matches(cluster, terms, 1)]
    off_topic = len(clusters) - len(on_topic)

    stories: list[dict[str, Any]] = []
    for window in windows:
        pool = [cluster for cluster in on_topic if any(_within_window(item, window) for item in cluster.candidates)]
        candidates_in_window = [item for cluster in pool for item in cluster.candidates if _within_window(item, window)]
        scoped_clusters = cluster_candidates(candidates_in_window)[0] if candidates_in_window else pool
        scoped = [cluster for cluster in scoped_clusters if cluster_matches(cluster, terms, 1)]
        built = [
            story
            for story in (build_story(cluster, resolved_query, category_id, resolved_region, paper_id) for cluster in scoped)
            if story is not None
        ]
        stories = _sort_priority_then_newest(built)
        if len(stories) >= limit:
            break

    return stories, clusters, on_topic, off_topic, merged


async def _run_search(
    *,
    query: str,
    newspaper: str = DEFAULT_NEWSPAPER,
    category: str,
    region: str,
    language: str,
    limit: int,
    mode: str | None = None,
    sub_queries: list[str] | None = None,
    exclude_urls: list[str] | None = None,
    timeframe: str | None = None,
) -> dict[str, Any]:
    paper_id, paper_cfg = newspaper_config(newspaper)
    category_id, config = category_config(category)
    region_info = region_config(region, language, category_id)
    resolved_region = region_info["region"]
    resolved_language = region_info["language"]
    resolved_query = build_query(category_id, config, query, paper_id)

    resolved_mode = (mode or "").strip().lower()
    if not resolved_mode:
        resolved_mode = "category_desk" if not query.strip() else "custom"
    merge_static_feeds = resolved_mode == "category_desk"

    feeds: list[str] = []
    if merge_static_feeds:
        seen_feeds: set[str] = set()
        for url in [*(config.get("feeds") or []), *(paper_cfg.get("feeds") or [])]:  # type: ignore[union-attr]
            s = str(url)
            if s and s not in seen_feeds:
                seen_feeds.add(s)
                feeds.append(s)

    site_group_1 = " OR ".join(f"site:{d}" for d in PRIORITY_SITE_OPERATORS[:5])
    site_group_2 = " OR ".join(f"site:{d}" for d in PRIORITY_SITE_OPERATORS[5:])
    google_queries: list[str] = [resolved_query]

    if merge_static_feeds and category_id != CUSTOM_CATEGORY:
        google_queries.append(f"({resolved_query}) ({site_group_1})")
        google_queries.append(f"({resolved_query}) ({site_group_2})")
        if paper_id == "spanish":
            es_sites = " OR ".join(f"site:{d}" for d in SPANISH_SITE_OPERATORS)
            google_queries.append(f"({resolved_query}) ({es_sites})")
        elif paper_id == "urban" and category_id not in ("music", "celebrity-gossip", "entertainment"):
            google_queries.append(f"({resolved_query}) (urban OR culture OR hip hop OR community)")
        elif paper_id == "sports" and category_id != "sports":
            google_queries.append(f"({resolved_query}) (athlete OR sports OR NFL OR NBA)")

    for extra in sub_queries or []:
        extra = extra.strip()
        if extra and extra.lower() != resolved_query.lower() and extra not in google_queries:
            google_queries.append(extra)

    feed_count = 4 + len(feeds)
    excluded = {canonical_url(url) for url in (exclude_urls or []) if canonical_url(url)}
    terms = relevance_terms(category_id, query)
    windows = _window_ladder(timeframe)

    async with httpx.AsyncClient(
        timeout=httpx.Timeout(FEED_TIMEOUT_SECONDS, connect=4.0),
        headers=_HEADERS,
        follow_redirects=True,
    ) as client:
        pass1_tasks: list[Any] = [
            collect_ddgs(resolved_query, resolved_region, max(40, limit * 5)),
            collect_bing_news(client, resolved_query, region_info),
            collect_outlet_feeds(client, feeds),
            collect_agent_reach(resolved_query, limit=min(10, max(5, limit))),
        ]
        pass1_tasks.extend(collect_google_news(client, item, region_info) for item in google_queries[:5])
        results = await asyncio.gather(*pass1_tasks, return_exceptions=True)

        collected: list[Candidate] = [
            candidate
            for result in results
            if not isinstance(result, Exception)
            for candidate in result
        ]
        candidates = _tag_priority(dedupe_candidates(collected), paper_id)
        if excluded:
            candidates = [c for c in candidates if canonical_url(c.url) not in excluded]

        stories, clusters, on_topic, off_topic, merged = _select_from_candidates(
            candidates,
            terms=terms,
            windows=windows,
            resolved_query=resolved_query,
            category_id=category_id,
            resolved_region=resolved_region,
            paper_id=paper_id,
            limit=limit,
        )

        # Pass 2: Tier-2 & broad waterfall when Pass 1 yielded < limit stories on a category desk.
        if merge_static_feeds and category_id != CUSTOM_CATEGORY and len(stories) < limit:
            broad_q = build_broad_query(category_id, config, paper_id)
            tier2_extra = [u for u in TIER2_US_FEEDS if u not in feeds][:6]
            feed_count += len(tier2_extra)
            pass2_tasks: list[Any] = [
                collect_google_news(client, broad_q, region_info),
                collect_google_news(client, f"({broad_q}) ({site_group_1} OR {site_group_2})", region_info),
                collect_bing_news(client, broad_q, region_info),
                collect_ddgs(broad_q, resolved_region, max(30, limit * 3)),
                collect_outlet_feeds(client, tier2_extra),
            ]
            try:
                pass2_results = await asyncio.wait_for(
                    asyncio.gather(*pass2_tasks, return_exceptions=True),
                    timeout=9.0,
                )
                for result in pass2_results:
                    if not isinstance(result, Exception):
                        collected.extend(result)
            except asyncio.TimeoutError:
                pass

            candidates = _tag_priority(dedupe_candidates(collected), paper_id)
            if excluded:
                candidates = [c for c in candidates if canonical_url(c.url) not in excluded]
            stories, clusters, on_topic, off_topic, merged = _select_from_candidates(
                candidates,
                terms=terms,
                windows=windows,
                resolved_query=resolved_query,
                category_id=category_id,
                resolved_region=resolved_region,
                paper_id=paper_id,
                limit=limit,
            )

        # Tier C: if still < limit on a category desk, fill cleanly from priority/desk clusters (flagged fallback=True).
        if merge_static_feeds and len(stories) < limit and off_topic > 0:
            existing_urls = {s["sourceUrl"] for s in stories}
            on_topic_ids = {id(c) for c in on_topic}
            extra_clusters = [c for c in clusters if id(c) not in on_topic_ids]
            for cluster in extra_clusters:
                s = build_story(cluster, resolved_query, category_id, resolved_region, paper_id)
                if s and s["sourceUrl"] not in existing_urls:
                    s["fallback"] = True
                    stories.append(s)
                    existing_urls.add(s["sourceUrl"])
                if len(stories) >= limit + 6:
                    break

        stories = _sort_priority_then_newest(stories)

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

        selected = _diversify_stories(deduped, limit + 4, per_outlet=3)
        if selected:
            try:
                selected = await asyncio.wait_for(_resolve_story_urls(selected, paper_id), timeout=11.0)
            except asyncio.TimeoutError:
                pass
        stories = _diversify_stories(_sort_priority_then_newest(selected), limit, per_outlet=3)

    for index, story in enumerate(stories, start=1):
        story["rank"] = index

    priority_hits = sum(1 for story in stories if story.get("priorityChannel"))
    now = datetime.now(timezone.utc)
    note = None
    if not stories:
        note = "No live stories were found for this query right now. Try a broader topic or rephrase it."
    elif len(stories) < limit:
        note = f"Found {len(stories)} live {len(stories) == 1 and 'story' or 'stories'} for this query; nothing was fabricated."

    return {
        "engine": "research-engine",
        "generatedAt": iso(now),
        "newspaper": paper_id,
        "newspaperLabel": str(paper_cfg["label"]),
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
            "feeds": feed_count,
            "priorityHits": priority_hits,
        },
        "note": note,
    }


async def run_search(
    *,
    query: str | None,
    newspaper: str = DEFAULT_NEWSPAPER,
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
    paper_id, paper_cfg = newspaper_config(newspaper)
    category_id, _ = category_config(category)
    region_info = region_config(region or str(paper_cfg["region"]), language or str(paper_cfg["language"]), category_id)
    key = json.dumps(
        {
            "p": paper_id,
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
                newspaper=paper_id,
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
