"""Fast web research endpoints for the Brand Forge branding harness.

`ddgs` supplies live multi-region results; `crawl4ai` (with an httpx fallback)
reads a chosen page. Both paths share one bounded in-memory TTL cache so
repeated competitor, naming and presence checks cost milliseconds.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import time
from typing import Any
from urllib.parse import urlparse

from scrape import scrape_article
from search import clean_text, domain_of, parse_date

try:
    from ddgs import DDGS  # type: ignore
except Exception:  # pragma: no cover - ddgs is a required runtime dependency
    DDGS = None  # type: ignore[assignment]

CACHE_TTL_SECONDS = 600
MAX_CACHE_ENTRIES = 200
MAX_RESULTS = 20
READ_TIMEOUT_SECONDS = 45.0

_cache: dict[str, tuple[float, Any]] = {}


def cache_size() -> int:
    return len(_cache)


def cache_clear() -> None:
    _cache.clear()


def _cache_key(prefix: str, payload: dict[str, Any]) -> str:
    serialised = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return f"{prefix}:{hashlib.sha256(serialised.encode('utf-8')).hexdigest()}"


def _cached(key: str) -> Any | None:
    hit = _cache.get(key)
    if hit is None:
        return None
    stored_at, value = hit
    if time.monotonic() - stored_at >= CACHE_TTL_SECONDS:
        _cache.pop(key, None)
        return None
    return value


def _remember(key: str, value: Any) -> Any:
    if len(_cache) >= MAX_CACHE_ENTRIES:
        oldest = min(_cache.items(), key=lambda item: item[1][0], default=None)
        if oldest:
            _cache.pop(oldest[0], None)
    _cache[key] = (time.monotonic(), value)
    return value


def _ddgs_text(query: str, region: str, max_results: int) -> list[dict[str, Any]]:
    if DDGS is None:
        return []
    try:
        with DDGS(timeout=12) as client:
            rows = client.text(
                query,
                region=region or "wt-wt",
                safesearch="moderate",
                max_results=max_results,
            )
            return [dict(row) if isinstance(row, dict) else {} for row in rows or []]
    except Exception:
        return []


def _ddgs_news(query: str, region: str, max_results: int) -> list[dict[str, Any]]:
    if DDGS is None:
        return []
    try:
        with DDGS(timeout=12) as client:
            rows = client.news(
                query,
                region=region or "wt-wt",
                safesearch="moderate",
                timelimit="m",
                max_results=max_results,
            )
            return [dict(row) if isinstance(row, dict) else {} for row in rows or []]
    except Exception:
        return []


def _result(row: dict[str, Any], *, via: str) -> dict[str, Any] | None:
    url = str(row.get("url") or row.get("href") or "").strip()
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return None
    title = clean_text(str(row.get("title") or ""), 240)
    if len(title) < 4:
        return None
    snippet = clean_text(str(row.get("body") or row.get("snippet") or row.get("summary") or ""), 900)
    source = clean_text(str(row.get("source") or ""), 120) or domain_of(url)
    published = parse_date(row.get("date") or row.get("published"))
    return {
        "title": title,
        "url": url,
        "snippet": snippet,
        "source": source,
        "domain": domain_of(url),
        "publishedAt": published.isoformat() if published else None,
        "image": str(row.get("image") or "") or None,
        "via": via,
    }


async def web_search(
    query: str,
    region: str = "wt-wt",
    language: str = "en",
    limit: int = 10,
    fresh: bool = False,
) -> dict[str, Any]:
    """Live web + news results, normalised and cached."""
    cleaned = query.strip()[:300]
    if len(cleaned) < 2:
        raise ValueError("A search query of at least two characters is required.")
    region = region.strip()[:12] or "wt-wt"
    language = language.strip()[:8] or "en"
    limit = max(1, min(MAX_RESULTS, limit))
    key = _cache_key("research-search", {"q": cleaned.lower(), "r": region, "l": language, "n": limit})
    cached = None if fresh else _cached(key)
    if cached is not None:
        return {**cached, "cached": True}

    started = time.monotonic()
    text_rows, news_rows = await asyncio.gather(
        asyncio.to_thread(_ddgs_text, cleaned, region, limit),
        asyncio.to_thread(_ddgs_news, cleaned, region, limit),
        return_exceptions=True,
    )
    batches: list[tuple[list[dict[str, Any]], str]] = []
    if isinstance(text_rows, list):
        batches.append((text_rows, "web"))
    if isinstance(news_rows, list):
        batches.append((news_rows, "news"))

    results: list[dict[str, Any]] = []
    seen: set[str] = set()
    for rows, via in batches:
        for row in rows:
            item = _result(row, via=via)
            if not item:
                continue
            identity = item["url"].rstrip("/").lower()
            if identity in seen:
                continue
            seen.add(identity)
            results.append(item)
            if len(results) >= limit:
                break
        if len(results) >= limit:
            break

    payload = {
        "query": cleaned,
        "region": region,
        "language": language,
        "results": results,
        "resultCount": len(results),
        "elapsedMs": round((time.monotonic() - started) * 1000),
    }
    _remember(key, payload)
    return {**payload, "cached": False}


async def web_read(url: str, max_chars: int = 24_000, fresh: bool = False) -> dict[str, Any]:
    """Read one public page; returns clean editorial text, not raw HTML."""
    cleaned = url.strip()[:2048]
    if not cleaned:
        raise ValueError("A source URL is required.")
    max_chars = max(1_000, min(60_000, max_chars))
    key = _cache_key("research-read", {"url": cleaned, "chars": max_chars})
    cached = None if fresh else _cached(key)
    if cached is not None:
        return {**cached, "cached": True}

    started = time.monotonic()
    article = await asyncio.wait_for(
        scrape_article(cleaned, include_images=False, max_images=0),
        timeout=READ_TIMEOUT_SECONDS,
    )
    payload = {
        "url": cleaned,
        "finalUrl": article.get("url") or cleaned,
        "title": article.get("title") or "",
        "siteName": article.get("siteName") or "",
        "byline": article.get("byline") or "",
        "publishedAt": article.get("publishedAt"),
        "excerpt": article.get("excerpt") or "",
        "text": (article.get("text") or "")[:max_chars],
        "wordCount": article.get("wordCount") or 0,
        "extraction": article.get("extraction"),
        "elapsedMs": round((time.monotonic() - started) * 1000),
    }
    _remember(key, payload)
    return {**payload, "cached": False}
