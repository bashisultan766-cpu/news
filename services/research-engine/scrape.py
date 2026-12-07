"""Full-article extraction with Scrapling, Trafilatura, Crawl4AI & Agent-Reach.

Multi-tier free extraction waterfall (strictly SSRF-guarded):
1. Unwrap obfuscated Google News URLs (`googlenewsdecoder`) to real publisher URLs.
2. TLS-impersonated HTTP fetch via Scrapling (`AsyncFetcher`) or `httpx`.
3. Headless browser render via `Crawl4AI` or Scrapling `StealthyFetcher` (no CAPTCHA bypass).
4. `trafilatura` + JSON-LD `NewsArticle` + BeautifulSoup layout extraction.
5. `agent-reach` (`web read`: Jina / Exa) & direct `r.jina.ai` fallback.
6. Wayback Machine snapshot & open-access cross-source synthesis.
"""

from __future__ import annotations

import asyncio
import html as html_lib
import ipaddress
import json
import re
import socket
from datetime import datetime, timezone
from typing import Any
from urllib.parse import parse_qs, unquote, urljoin, urlparse

import feedparser
import httpx
from bs4 import BeautifulSoup, Tag
from dateutil import parser as date_parser

from agent_reach_bridge import agent_reach_web_read
from config import USER_AGENT, bing_news_feed, google_news_feed, region_config

try:
    from ddgs import DDGS  # type: ignore
except Exception:
    try:
        from duckduckgo_search import DDGS  # type: ignore
    except Exception:
        DDGS = None  # type: ignore[assignment]

try:
    from crawl4ai import AsyncWebCrawler  # type: ignore

    CRAWL4AI_AVAILABLE = True
except Exception:
    AsyncWebCrawler = None  # type: ignore[assignment]
    CRAWL4AI_AVAILABLE = False

try:
    import trafilatura  # type: ignore

    TRAFILATURA_AVAILABLE = True
except Exception:
    trafilatura = None  # type: ignore[assignment]
    TRAFILATURA_AVAILABLE = False

try:
    from scrapling.fetchers import AsyncFetcher, StealthyFetcher  # type: ignore

    SCRAPLING_AVAILABLE = True
except Exception:
    AsyncFetcher = None  # type: ignore[assignment]
    StealthyFetcher = None  # type: ignore[assignment]
    SCRAPLING_AVAILABLE = False

try:
    from googlenewsdecoder import gnews_decoder_async  # type: ignore

    DECODER_AVAILABLE = True
except Exception:
    gnews_decoder_async = None  # type: ignore[assignment]
    DECODER_AVAILABLE = False


_HEADERS = {
    "User-Agent": USER_AGENT,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9,es;q=0.7",
    "Cache-Control": "no-cache",
}

_MAX_HTML_BYTES = 6_000_000
_MAX_IMAGES = 12
_JUNK_TAGS = ("script", "style", "noscript", "iframe", "form", "svg", "canvas", "aside", "footer", "header", "nav")
_JUNK_CLASSES = re.compile(
    r"(?:^|[\s_-])(cookie|consent|newsletter|subscribe|advert|adsbygoogle|promo|share|social|"
    r"related|recommended|outbrain|taboola|paywall|modal|popup|banner|nav|navigation|menu|"
    r"breadcrumb|comment|comments|footer)(?:$|[\s_-])",
    re.I,
)
_BAD_IMAGE = re.compile(
    r"(logo|icon|sprite|avatar|favicon|placeholder|tracking|pixel|1x1|spacer|advert|"
    r"web-ad|sponsor|support-provided|/themes/|/assets/|author|byline|profile|headshot|"
    r"contributor|masthead|userpic|related|sidebar|recirc)",
    re.I,
)
_AD_CONTEXT = re.compile(r"(support provided by|sponsored by|advertisement|paid content)", re.I)
_PAYWALL_MARKERS = re.compile(
    r"(paywall|subscribers? only|subscribe to (?:continue|read)|sign in to (?:continue|read)|"
    r"this (?:article|story) is for subscribers|you have reached your (?:article|free) limit|"
    r"performing security verification|just a moment\.\.\.|attention required! \| cloudflare)",
    re.I,
)
_MIN_ARTICLE_WORDS = 180
_OPEN_DOMAINS = {
    "bbc.co.uk", "bbc.com", "reuters.com", "apnews.com", "nbcnews.com",
    "abcnews.go.com", "cnn.com", "npr.org", "nypost.com", "pagesix.com", "people.com",
}
_AGGREGATOR_DOMAINS = {"news.google.com", "msn.com", "yahoo.com", "bing.com"}
_SKIP_PARAGRAPH = re.compile(
    r"^(sign up|subscribe|advertisement|advertising|read more|related|share this|follow us|"
    r"download the app|cookie|all rights reserved|photo:|image:|getty images)",
    re.I,
)
_CREDIT_RE = re.compile(
    r"(?:photo(?:\s+credit)?|image(?:\s+credit)?|credit|courtesy(?:\s+of)?|via)\s*[:\-]\s*([^|•\n]{2,120})",
    re.I,
)
_KNOWN_WIRE_RE = re.compile(
    r"\b(Getty Images|AP Photo|Associated Press|Reuters|AFP|Splash News|Backgrid|"
    r"MEGA|Shutterstock|NBC News|ABC News|CNN|CNN en Español|TMZ|Page Six|New York Post|"
    r"People|People en Español|Telemundo|Univision|El País|The Hollywood Gossip|HipHopDX|"
    r"MSN|ESPN|CBS|USA Today|WireImage|FilmMagic)\b",
    re.I,
)


def _assert_public_url(raw: str) -> str:
    """SSRF guard for every URL the service fetches (article or redirect)."""
    try:
        parsed = urlparse(raw)
    except Exception as exc:
        raise ValueError("That source URL is not valid.") from exc
    if parsed.scheme not in ("http", "https"):
        raise ValueError("Only http(s) article URLs are supported.")
    if parsed.port not in (None, 80, 443):
        raise ValueError("That source URL uses an unsupported port.")
    host = (parsed.hostname or "").lower().strip(".")
    if not host:
        raise ValueError("That source URL has no host.")
    if host in ("localhost",) or host.endswith((".localhost", ".local", ".internal", ".home", ".lan")):
        raise ValueError("That source URL is not public.")
    try:
        addresses = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ValueError("That source host could not be resolved.") from exc
    for address in addresses:
        ip = ipaddress.ip_address(address[4][0])
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        ):
            raise ValueError("That source URL resolves to a non-public address.")
    return raw


async def decode_google_news_url(url: str) -> str:
    """Resolve `news.google.com/rss/articles/...` to the actual publisher URL."""
    if not DECODER_AVAILABLE or gnews_decoder_async is None:
        return url
    host = (urlparse(url).hostname or "").lower()
    if "news.google.com" not in host or "/articles/" not in url:
        return url
    try:
        res = await asyncio.wait_for(gnews_decoder_async(url, timeout=8.0), timeout=10.0)
        if isinstance(res, dict) and res.get("status") and isinstance(res.get("decoded_url"), str):
            decoded = res["decoded_url"].strip()
            if decoded.startswith(("http://", "https://")) and "news.google.com" not in decoded:
                return decoded
    except Exception:
        pass
    return url


async def _fetch_scrapling_http(url: str) -> tuple[str, str]:
    if not SCRAPLING_AVAILABLE or AsyncFetcher is None:
        raise RuntimeError("scrapling is not installed")
    response = await asyncio.wait_for(
        AsyncFetcher.get(url, impersonate="chrome", stealthy_headers=True, retries=1, timeout=9, follow_redirects=True),
        timeout=11.0,
    )
    final_url = str(getattr(response, "url", None) or url)
    await asyncio.to_thread(_assert_public_url, final_url)
    html_text = str(getattr(response, "html_content", None) or "")
    if not html_text and getattr(response, "body", None):
        raw = response.body
        html_text = raw.decode("utf-8", errors="replace") if isinstance(raw, (bytes, bytearray)) else str(raw)
    if len(html_text) < 400:
        raise RuntimeError("scrapling HTTP returned empty body")
    return final_url, html_text[:_MAX_HTML_BYTES]


async def _fetch_fallback(url: str) -> tuple[str, str]:
    current = url
    async with httpx.AsyncClient(
        headers=_HEADERS,
        timeout=httpx.Timeout(10.0, connect=4.0),
        follow_redirects=False,
    ) as client:
        for _ in range(6):
            await asyncio.to_thread(_assert_public_url, current)
            response = await client.get(current)
            if response.status_code in (301, 302, 303, 307, 308):
                location = response.headers.get("location")
                if not location:
                    break
                current = urljoin(current, location)
                continue
            if response.status_code >= 400:
                raise ValueError(f"The publisher returned HTTP {response.status_code}.")
            content_type = response.headers.get("content-type", "")
            if "html" not in content_type and "xml" not in content_type:
                raise ValueError("That URL is not an HTML article.")
            body = response.content[:_MAX_HTML_BYTES]
            return str(response.url), body.decode(response.encoding or "utf-8", errors="replace")
    raise ValueError("The article redirected too many times.")


async def _fetch_crawl4ai(url: str) -> tuple[str, str]:
    if not CRAWL4AI_AVAILABLE or AsyncWebCrawler is None:
        raise RuntimeError("crawl4ai is not installed")
    async with AsyncWebCrawler(verbose=False) as crawler:
        result = await asyncio.wait_for(crawler.arun(url=url), timeout=14.0)
    html_text = getattr(result, "html", None)
    if not html_text or len(html_text) < 500:
        raise RuntimeError("crawl4ai returned no usable HTML")
    final_url = getattr(result, "url", None) or url
    await asyncio.to_thread(_assert_public_url, str(final_url))
    return str(final_url), str(html_text)[:_MAX_HTML_BYTES]


async def _fetch_scrapling_stealth(url: str) -> tuple[str, str]:
    """Headless browser render via Scrapling StealthyFetcher (no CAPTCHA solving)."""
    if not SCRAPLING_AVAILABLE or StealthyFetcher is None:
        raise RuntimeError("scrapling stealth fetcher is not installed")
    response = await asyncio.wait_for(
        StealthyFetcher.async_fetch(
            url,
            headless=True,
            network_idle=True,
            block_ads=True,
            disable_resources=True,
            timeout=12_000,
        ),
        timeout=14.0,
    )
    final_url = str(getattr(response, "url", None) or url)
    await asyncio.to_thread(_assert_public_url, final_url)
    html_text = str(getattr(response, "html_content", None) or "")
    if len(html_text) < 500:
        raise RuntimeError("scrapling stealth returned empty HTML")
    return final_url, html_text[:_MAX_HTML_BYTES]


# ---------------------------------------------------------------------------
# HTML layout, JSON-LD, Trafilatura & Image Source Credit extraction
# ---------------------------------------------------------------------------


def _meta(soup: BeautifulSoup, *names: str) -> str:
    for name in names:
        tag = soup.find("meta", attrs={"property": name}) or soup.find("meta", attrs={"name": name})
        if isinstance(tag, Tag) and tag.attrs is not None and tag.get("content"):
            value = str(tag["content"]).strip()
            if value:
                return value
    return ""


def _resolve(value: str | None, base: str) -> str:
    if not value:
        return ""
    value = value.strip()
    if value.startswith(("data:", "javascript:", "mailto:", "#")):
        return ""
    try:
        absolute = urljoin(base, value)
    except Exception:
        return ""
    if not absolute.startswith(("http://", "https://")):
        return ""
    return absolute


def _largest_srcset(value: str, base: str) -> str:
    best = ""
    best_width = -1
    for part in value.split(","):
        bits = part.strip().split()
        if not bits:
            continue
        candidate = bits[0]
        width = 0
        if len(bits) > 1:
            descriptor = bits[1].lower()
            try:
                width = int(descriptor.rstrip("w")) if descriptor.endswith("w") else int(float(descriptor.rstrip("x")) * 1000)
            except ValueError:
                width = 0
        if width > best_width:
            best_width = width
            best = candidate
    return _resolve(best, base)


def _image_url(tag: Tag, base: str) -> str:
    for attr in ("data-src", "data-lazy-src", "data-original", "data-url", "src"):
        value = tag.get(attr)
        if isinstance(value, str) and value.strip():
            resolved = _resolve(value, base)
            if resolved:
                return resolved
    srcset = tag.get("srcset") or tag.get("data-srcset")
    if isinstance(srcset, str) and srcset.strip():
        return _largest_srcset(srcset, base)
    return ""


def _caption(tag: Tag) -> str:
    parent = tag.find_parent("figure")
    scope = parent if isinstance(parent, Tag) else tag.parent
    if isinstance(scope, Tag):
        caption = scope.find("figcaption")
        if isinstance(caption, Tag) and caption.attrs is not None:
            text = caption.get_text(" ", strip=True)
            if text:
                return text[:400]
        for row in scope.find_all(True, limit=12):
            if not isinstance(row, Tag) or row.attrs is None:
                continue
            classes = " ".join(row.get("class") or []).lower()
            if "caption" in classes or "credit" in classes:
                text = row.get_text(" ", strip=True)
                if text:
                    return text[:400]
    return ""


def _extract_image_credit(soup: BeautifulSoup, cover_image: dict[str, Any] | None, site_name: str, url: str) -> str:
    """Extract photographer, agency, or publisher credit for Image Source."""
    meta_credit = _meta(soup, "og:image:credit", "image:credit", "twitter:image:alt")
    caption = str((cover_image or {}).get("caption") or "")
    alt = str((cover_image or {}).get("alt") or "")

    for text in (meta_credit, caption, alt):
        if not text:
            continue
        match = _CREDIT_RE.search(text)
        if match:
            return re.sub(r"\s+", " ", match.group(1)).strip()[:140]
        wire = _KNOWN_WIRE_RE.search(text)
        if wire:
            return wire.group(1)

    for node in soup.select(".credit, .photo-credit, .image-credit, figcaption .credit, [class*='credit']"):
        if isinstance(node, Tag) and node.attrs is not None:
            txt = re.sub(r"\s+", " ", node.get_text(" ", strip=True)).strip()
            if 3 <= len(txt) <= 120:
                return txt

    host = (urlparse(url).hostname or "").removeprefix("www.")
    return site_name or host or "Original Publisher"


def _extract_json_ld(soup: BeautifulSoup) -> dict[str, Any]:
    """Extract structured NewsArticle fields from application/ld+json when present."""
    for script in soup.find_all("script", attrs={"type": "application/ld+json"}):
        raw = script.string or script.get_text() or ""
        if not raw.strip():
            continue
        try:
            data = json.loads(raw)
        except Exception:
            continue
        stack = data if isinstance(data, list) else [data]
        while stack:
            item = stack.pop(0)
            if not isinstance(item, dict):
                continue
            if "@graph" in item and isinstance(item["@graph"], list):
                stack.extend(item["@graph"])
            item_type = str(item.get("@type") or "").lower()
            if any(k in item_type for k in ("newsarticle", "article", "reportage", "blogposting")):
                return item
    return {}


def _paragraph_context(img: Tag, paragraph_elements: list[Tag], paragraph_texts: dict[int, str]) -> tuple[str, int | None]:
    previous = None
    following = None
    for candidate in paragraph_elements:
        if candidate.get_text(" ", strip=True) == "":
            continue
        try:
            before = candidate.sourceline is not None and img.sourceline is not None and candidate.sourceline <= img.sourceline
        except Exception:
            before = False
        if before:
            previous = candidate
        elif following is None:
            following = candidate
    if previous is None or following is None:
        previous = img.find_previous("p") or previous
        following = img.find_next("p") or following
    parts = []
    index = None
    if isinstance(previous, Tag):
        text = previous.get_text(" ", strip=True)
        if len(text) > 30:
            parts.append(text)
        index = paragraph_elements.index(previous) if previous in paragraph_elements else None
    if isinstance(following, Tag):
        text = following.get_text(" ", strip=True)
        if len(text) > 30 and text not in parts:
            parts.append(text)
    context = " ".join(parts)
    context = re.sub(r"\s+", " ", context).strip()[:700]
    return context, index


def _choose_container(soup: BeautifulSoup) -> Tag:
    candidates: list[tuple[int, Tag]] = []
    for selector in (
        "article",
        "[role='main']",
        "main",
        ".article-body",
        ".article__body",
        ".story-body",
        ".entry-content",
        ".post-content",
        ".content-body",
        "#article-body",
    ):
        for node in soup.select(selector):
            if not isinstance(node, Tag) or node.attrs is None:
                continue
            text = node.get_text(" ", strip=True)
            candidates.append((len(text), node))
    body = soup.body if isinstance(soup.body, Tag) else soup
    body_text = body.get_text(" ", strip=True)
    candidates.append((len(body_text) // 2, body))
    candidates.sort(key=lambda item: item[0], reverse=True)
    return candidates[0][1] if candidates else soup


def _extract_paragraphs(container: Tag) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[Tag], dict[int, str]]:
    paragraphs: list[dict[str, Any]] = []
    sections: list[dict[str, Any]] = []
    current_section: dict[str, Any] | None = None
    paragraph_elements: list[Tag] = []
    paragraph_texts: dict[int, str] = {}
    seen: set[str] = set()
    total_chars = 0

    for node in container.find_all(["h2", "h3", "p"]):
        if not isinstance(node, Tag) or node.attrs is None:
            continue
        if node.find_parent(["figure", "blockquote"]) and node.name == "p":
            continue
        text = re.sub(r"\s+", " ", node.get_text(" ", strip=True))
        if node.name in ("h2", "h3"):
            if len(text) < 4 or len(text) > 220:
                continue
            current_section = {"heading": text, "paragraphs": []}
            sections.append(current_section)
            if len(sections) > 30:
                break
            continue
        if len(text) < 40 or len(text) > 4000:
            continue
        if _SKIP_PARAGRAPH.search(text):
            continue
        key = text.lower()[:180]
        if key in seen:
            continue
        seen.add(key)
        total_chars += len(text)
        if total_chars > 45_000 or len(paragraphs) >= 180:
            break
        clean = {"index": len(paragraphs), "text": text}
        paragraphs.append(clean)
        paragraph_texts[len(paragraph_elements)] = text
        paragraph_elements.append(node)
        if current_section is None:
            current_section = {"heading": "", "paragraphs": []}
            sections.append(current_section)
        current_section["paragraphs"].append(text)

    return paragraphs, sections, paragraph_elements, paragraph_texts


_AUTHOR_CONTEXT = re.compile(
    r"(author|byline|avatar|profile|contributor|headshot|masthead|writer|userpic)", re.I
)
_NON_ARTICLE_REGION = re.compile(
    r"(related|recommended|sidebar|recirc|advert|ads|promo|share|social|footer|comment|subscribe|newsletter)",
    re.I,
)


def _inside_non_article_region(tag: Tag, container: Tag) -> bool:
    parent = tag.parent
    while isinstance(parent, Tag):
        if parent is container:
            return False
        name = (parent.name or "").lower()
        if name in ("aside", "footer", "header", "nav", "form"):
            return True
        identity = " ".join(parent.get("class") or []) + " " + str(parent.get("id") or "")
        if _AUTHOR_CONTEXT.search(identity) or _NON_ARTICLE_REGION.search(identity) or _JUNK_CLASSES.search(identity):
            return True
        parent = parent.parent
    return False


def _trafilatura_extract(html_text: str, url: str) -> dict[str, Any]:
    if not TRAFILATURA_AVAILABLE or trafilatura is None:
        return {}
    try:
        doc = trafilatura.bare_extraction(
            html_text,
            url=url,
            with_metadata=True,
            include_images=True,
            include_comments=False,
            favor_recall=True,
        )
        if doc is None:
            return {}
        if hasattr(doc, "as_dict"):
            data = doc.as_dict()
            return data if isinstance(data, dict) else {}
        return doc if isinstance(doc, dict) else {}
    except Exception:
        return {}


def extract_article(html_text: str, url: str, max_images: int = _MAX_IMAGES) -> dict[str, Any]:
    soup_raw = BeautifulSoup(html_text, "html.parser")
    ld = _extract_json_ld(soup_raw)
    traf = _trafilatura_extract(html_text, url)

    soup = BeautifulSoup(html_text, "html.parser")
    for tag in soup.find_all(_JUNK_TAGS):
        tag.decompose()
    for tag in list(soup.find_all(True)):
        if not isinstance(tag, Tag) or tag.attrs is None:
            continue
        classes = " ".join(tag.get("class") or [])
        identity = f"{classes} {tag.get('id') or ''}"
        if _JUNK_CLASSES.search(identity):
            tag.decompose()
    for node in soup.find_all(["p", "div", "span"]):
        if not isinstance(node, Tag) or node.attrs is None:
            continue
        style = str(node.get("style") or "").replace(" ", "").lower()
        if "display:none" in style or "visibility:hidden" in style:
            node.decompose()

    h1 = soup.find("h1")
    title = (
        str(traf.get("title") or "")
        or str(ld.get("headline") or "")
        or _meta(soup, "og:title", "twitter:title")
        or (h1.get_text(" ", strip=True) if isinstance(h1, Tag) and h1.attrs is not None else "")
        or (soup.title.get_text(" ", strip=True) if isinstance(soup.title, Tag) and soup.title.attrs is not None else "")
    )
    title = re.sub(r"\s+", " ", title).strip()
    site_name = (
        str(traf.get("sitename") or "")
        or _meta(soup, "og:site_name", "application-name")
        or urlparse(url).hostname
        or ""
    )
    byline = str(traf.get("author") or "") or _meta(soup, "author", "article:author", "parsely-author")
    if not byline:
        node = soup.select_one("[rel='author'], .byline, .author")
        if isinstance(node, Tag) and node.attrs is not None:
            byline = node.get_text(" ", strip=True)[:160]
    published_raw = (
        str(traf.get("date") or "")
        or str(ld.get("datePublished") or "")
        or _meta(soup, "article:published_time", "datePublished", "og:published_time", "date")
    )
    published = None
    if published_raw:
        try:
            published = date_parser.parse(published_raw).isoformat()
        except (ValueError, OverflowError):
            published = None
    excerpt = str(traf.get("description") or "") or _meta(soup, "og:description", "description", "twitter:description")

    container = _choose_container(soup)
    paragraphs, sections, paragraph_elements, paragraph_texts = _extract_paragraphs(container)
    bs_text = "\n\n".join(
        "\n\n".join(
            ([str(section["heading"])] if section.get("heading") else [])
            + [str(paragraph) for paragraph in section["paragraphs"]]
        )
        for section in sections
    ).strip()
    if not bs_text:
        bs_text = "\n\n".join(item["text"] for item in paragraphs).strip()

    # Compare Trafilatura & JSON-LD articleBody against BeautifulSoup body
    traf_text = str(traf.get("text") or "").strip()
    ld_body = str(ld.get("articleBody") or "").strip()
    best_text = max((bs_text, traf_text, ld_body), key=lambda t: len(re.findall(r"\S+", t)))
    if best_text != bs_text and len(best_text) > len(bs_text):
        split_paras = [p.strip() for p in re.split(r"\n{2,}|(?<=\.)\s+(?=[A-ZÁÉÍÓÚÑ])", best_text) if len(p.strip()) >= 40]
        if split_paras:
            paragraphs = [{"index": i, "text": p[:4000]} for i, p in enumerate(split_paras[:180])]
            sections = [{"heading": "", "paragraphs": [p["text"] for p in paragraphs]}]

    cover_url = _resolve(
        _meta(soup, "og:image", "og:image:url", "twitter:image", "twitter:image:src")
        or (str(traf.get("image") or "") if isinstance(traf.get("image"), str) else ""),
        url,
    )
    if not cover_url and ld.get("image"):
        ld_img = ld["image"]
        if isinstance(ld_img, str):
            cover_url = _resolve(ld_img, url)
        elif isinstance(ld_img, dict) and ld_img.get("url"):
            cover_url = _resolve(str(ld_img["url"]), url)
        elif isinstance(ld_img, list) and ld_img:
            first_ld = ld_img[0]
            if isinstance(first_ld, str):
                cover_url = _resolve(first_ld, url)
            elif isinstance(first_ld, dict) and first_ld.get("url"):
                cover_url = _resolve(str(first_ld["url"]), url)

    if not cover_url:
        link = soup.find("link", rel=lambda value: value and "image_src" in value)
        if isinstance(link, Tag):
            cover_url = _resolve(str(link.get("href") or ""), url)
    if not cover_url:
        for first_img in container.find_all("img"):
            if not isinstance(first_img, Tag) or first_img.attrs is None:
                continue
            if _inside_non_article_region(first_img, container):
                continue
            candidate_src = _image_url(first_img, url)
            if (
                candidate_src
                and not _BAD_IMAGE.search(candidate_src)
                and not _BAD_IMAGE.search(str(first_img.get("alt") or ""))
            ):
                cover_url = candidate_src
                break
    if cover_url and _BAD_IMAGE.search(cover_url):
        cover_url = ""

    image_tags: list[Tag] = [
        tag for tag in container.find_all("img")
        if isinstance(tag, Tag) and tag.attrs is not None
    ]

    images: list[dict[str, Any]] = []
    seen_images: set[str] = set()
    for tag in image_tags:
        if _inside_non_article_region(tag, container):
            continue
        source = _image_url(tag, url)
        if not source or source in seen_images:
            continue
        lowered = source.lower()
        alt = str(tag.get("alt") or "").strip()[:400]
        caption = _caption(tag)
        context, paragraph_index = _paragraph_context(tag, paragraph_elements, paragraph_texts)
        if (
            lowered.endswith((".svg", ".gif"))
            or _BAD_IMAGE.search(source)
            or _BAD_IMAGE.search(alt)
            or _AD_CONTEXT.search(f"{caption} {context}")
        ):
            continue
        width = str(tag.get("width") or "")
        height = str(tag.get("height") or "")
        if width.isdigit() and int(width) <= 2:
            continue
        if height.isdigit() and int(height) <= 2:
            continue
        seen_images.add(source)
        images.append(
            {
                "url": source,
                "alt": alt,
                "caption": caption,
                "context": context,
                "paragraphIndex": paragraph_index,
                "role": "cover" if cover_url and source == cover_url else "inline",
            }
        )
        if len(images) >= max(1, max_images):
            break

    if cover_url and cover_url not in seen_images and max_images > 0:
        images.insert(0, {
            "url": cover_url,
            "alt": _meta(soup, "twitter:image:alt") or title[:200],
            "caption": "",
            "context": excerpt[:400],
            "paragraphIndex": 0,
            "role": "cover",
        })

    if cover_url:
        for item in images:
            item["role"] = "cover" if item["url"] == cover_url else "inline"

    cover_image = next((item for item in images if item["role"] == "cover"), None)
    if cover_image is None and images:
        images[0]["role"] = "cover"
        cover_image = images[0]

    image_credit = _extract_image_credit(soup, cover_image, site_name, url)

    return {
        "url": url,
        "title": title[:400],
        "siteName": site_name[:160],
        "byline": byline[:200],
        "publishedAt": published,
        "excerpt": re.sub(r"\s+", " ", excerpt).strip()[:600],
        "coverImage": cover_image,
        "imageCredit": image_credit,
        "images": images,
        "sections": sections,
        "paragraphs": paragraphs,
        "text": best_text[:60_000],
        "wordCount": len(re.findall(r"\S+", best_text)),
        "imageCount": len(images),
    }


def _article_words(result: dict[str, Any] | None) -> int:
    return int((result or {}).get("wordCount") or 0)


def _title_from_url(url: str) -> str:
    slug = unquote(urlparse(url).path.rstrip("/").split("/")[-1])
    return re.sub(r"[_-]+", " ", slug).strip().title()[:180] or "Publisher article"


def _reader_html(text: str, original_url: str) -> str:
    """Turn Jina Reader / Agent-Reach markdown into HTML for layout extraction."""
    title = ""
    pictures: list[str] = []
    paragraphs: list[str] = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("---"):
            continue
        image = re.match(r"^!\[([^\]]*)\]\((https?://[^)\s]+)\)", line)
        if image:
            alt = html_lib.escape(image.group(1)[:200])
            src = html_lib.escape(image.group(2), quote=True)
            pictures.append(f'<img src="{src}" alt="{alt}">')
            continue
        if line.startswith("# ") and not title:
            title = line[2:].strip()
            continue
        if line.lower().startswith("title:") and not title:
            title = line.split(":", 1)[1].strip()
            continue
        if line.startswith(">"):
            line = line[1:].strip()
        if len(line) >= 20 and not line.startswith("["):
            paragraphs.append(f"<p>{html_lib.escape(line)}</p>")

    safe_title = html_lib.escape(title or _title_from_url(original_url))
    return (
        "<html><head>"
        f'<meta property="og:title" content="{safe_title}">'
        f'<meta property="og:url" content="{html_lib.escape(original_url, quote=True)}">'
        "</head><body><article>"
        f"<h1>{safe_title}</h1>"
        + "".join(pictures[:_MAX_IMAGES])
        + "".join(paragraphs[:180])
        + "</article></body></html>"
    )


async def _fetch_jina_reader(url: str) -> tuple[str, str]:
    reader_url = "https://r.jina.ai/" + url
    async with httpx.AsyncClient(
        headers={**_HEADERS, "Accept": "text/plain", "X-Return-Format": "markdown"},
        timeout=httpx.Timeout(25.0, connect=6.0),
        follow_redirects=True,
    ) as client:
        response = await client.get(reader_url)
    if response.status_code >= 400 or len(response.text.strip()) < 200:
        raise ValueError("Jina Reader could not read that publisher.")
    if _PAYWALL_MARKERS.search(response.text[:4096]):
        raise ValueError("Jina Reader hit a verification wall.")
    return url, _reader_html(response.text, url)


async def _fetch_wayback_snapshot(url: str) -> tuple[str, str]:
    async with httpx.AsyncClient(
        headers=_HEADERS,
        timeout=httpx.Timeout(25.0, connect=6.0),
        follow_redirects=True,
    ) as client:
        index = await client.get(
            "https://web.archive.org/cdx/search/cdx",
            params=[
                ("url", url),
                ("output", "json"),
                ("filter", "statuscode:200"),
                ("filter", "mimetype:text/html"),
                ("collapse", "digest"),
                ("fl", "timestamp,original"),
                ("limit", "5"),
            ],
        )
        if index.status_code >= 400:
            raise ValueError("The archive index is unavailable.")
        rows = index.json()
        if not isinstance(rows, list) or len(rows) < 2:
            raise ValueError("No archived snapshot exists for that URL.")
        timestamp = str(rows[1][0])
        snapshot = f"https://web.archive.org/web/{timestamp}id_/{url}"
        response = await client.get(snapshot)
        if response.status_code >= 400:
            raise ValueError("The archived snapshot could not be read.")
        body = response.content[:_MAX_HTML_BYTES].decode(response.encoding or "utf-8", errors="replace")
        return url, body


def _clean_snippet(value: str) -> str:
    if not value:
        return ""
    return re.sub(r"\s+", " ", BeautifulSoup(value, "html.parser").get_text(" ")).strip()[:600]


def _rss_image(entry: Any) -> str:
    media = entry.get("media_content") or []
    if media and isinstance(media[0], dict) and media[0].get("url"):
        return str(media[0]["url"])
    for link in entry.get("links") or []:
        if "image" in str(link.get("type") or "").lower() and link.get("href"):
            return str(link["href"])
    return ""


def _rss_coverage(title: str, region_key: str = "us-en") -> list[dict[str, str]]:
    region = region_config(region_key, "es" if region_key.startswith("es") else "en", "inmate-news")
    feed = google_news_feed(title, region)
    parsed = feedparser.parse(feed)
    rows: list[dict[str, str]] = []
    for entry in parsed.entries[:12]:
        link = str(entry.get("link") or "")
        if not link.startswith(("http://", "https://")):
            continue
        host = (urlparse(link).hostname or "").lower().removeprefix("www.")
        source = entry.get("source") or {}
        name = str(source.get("title") or "")
        if not name and host in _OPEN_DOMAINS:
            name = host.split(".")[0].title()
        rows.append({
            "url": link,
            "name": name or host,
            "summary": _clean_snippet(str(entry.get("summary") or "")),
            "image": _rss_image(entry),
        })
    return rows


def _ddgs_coverage(title: str) -> list[dict[str, str]]:
    if DDGS is None:
        return []
    try:
        results = DDGS().news(title, max_results=8)
    except Exception:
        return []
    rows: list[dict[str, str]] = []
    for item in results if isinstance(results, list) else []:
        if not isinstance(item, dict):
            continue
        link = str(item.get("url") or item.get("href") or "")
        if not link.startswith(("http://", "https://")):
            continue
        rows.append({
            "url": link,
            "name": str(item.get("source") or urlparse(link).hostname or "Open coverage"),
            "summary": _clean_snippet(str(item.get("body") or item.get("description") or "")),
            "image": "",
        })
    return rows


def _bing_coverage(query: str, region_key: str = "us-en") -> list[dict[str, str]]:
    region = region_config(region_key, "es" if region_key.startswith("es") else "en", "inmate-news")
    parsed = feedparser.parse(bing_news_feed(query, region))
    rows: list[dict[str, str]] = []
    for entry in parsed.entries[:12]:
        link = str(entry.get("link") or "")
        target = parse_qs(urlparse(link).query).get("url", [link])[0]
        if not target.startswith(("http://", "https://")):
            continue
        host = (urlparse(target).hostname or "").lower().removeprefix("www.")
        if host in _AGGREGATOR_DOMAINS:
            continue
        source = entry.get("source") or {}
        rows.append({
            "url": target,
            "name": str(source.get("title") or host or "Open coverage"),
            "summary": _clean_snippet(str(entry.get("summary") or "")),
            "image": _rss_image(entry),
        })
    return rows


def _apply_coverage_hints(result: dict[str, Any], hint: dict[str, str]) -> None:
    if not result.get("excerpt") and hint.get("summary"):
        result["excerpt"] = hint["summary"]


def _looks_spanish_title(text: str) -> bool:
    return bool(re.search(r"[áéíóúüñ¿¡]|\b(?:el|la|los|las|de|del|en|para|con|por|su|sus|como)\b", text, re.I))


async def _synthesise_open_coverage(
    original_url: str, title_hint: str, max_images: int
) -> dict[str, Any] | None:
    plain = title_hint.lower().replace("’", "").replace("'", "")
    words = [word for word in re.split(r"[^a-z0-9áéíóúüñ]+", plain) if len(word) > 2]
    short = " ".join(words[:6]) or title_hint
    region_key = "es-us" if _looks_spanish_title(title_hint) else "us-en"

    results = await asyncio.gather(
        asyncio.to_thread(_bing_coverage, short, region_key),
        asyncio.to_thread(_rss_coverage, f'"{title_hint}"' if len(title_hint) > 12 else title_hint, region_key),
        asyncio.to_thread(_ddgs_coverage, short),
        return_exceptions=True,
    )
    hints: list[dict[str, str]] = []
    for batch in results:
        if isinstance(batch, list):
            hints.extend(batch)

    seen: set[str] = set()
    attempted = 0
    for hint in hints:
        if attempted >= 6:
            break
        try:
            link = await asyncio.wait_for(decode_google_news_url(hint["url"]), timeout=4.0)
        except Exception:
            continue
        host = (urlparse(link).hostname or "").lower().removeprefix("www.")
        if link in seen or link == original_url or host in _AGGREGATOR_DOMAINS:
            continue
        seen.add(link)
        attempted += 1

        result: dict[str, Any] | None = None
        final_url = link
        try:
            final_url, html_text = await asyncio.wait_for(
                _fetch_scrapling_http(link) if SCRAPLING_AVAILABLE else _fetch_fallback(link),
                timeout=6.0,
            )
            result = extract_article(html_text, final_url, max_images)
        except Exception:
            pass

        if result and _article_words(result) >= 40:
            _apply_coverage_hints(result, hint)
            result["url"] = final_url
            result["siteName"] = result.get("siteName") or hint.get("name") or "Open coverage"
            result["extraction"] = "cross-source"
            result["originalUrl"] = original_url
            return result

        if len(hint.get("summary") or "") >= 60:
            summary = hint["summary"]
            cover_url = hint.get("image") if isinstance(hint.get("image"), str) and str(hint.get("image")).startswith(("http://", "https://")) else ""
            publisher_credit = hint.get("name") or host or "Original Publisher"
            minimal: dict[str, Any] = {
                "url": final_url,
                "title": title_hint[:400],
                "siteName": publisher_credit,
                "byline": "",
                "publishedAt": None,
                "excerpt": summary[:600],
                "coverImage": (
                    {
                        "url": cover_url,
                        "alt": title_hint[:200],
                        "caption": "",
                        "context": summary[:400],
                        "paragraphIndex": 0,
                        "role": "cover",
                    }
                    if cover_url
                    else None
                ),
                "imageCredit": publisher_credit,
                "images": [],
                "sections": [{"heading": "", "paragraphs": [summary]}],
                "paragraphs": [{"index": 0, "text": summary}],
                "text": summary,
                "wordCount": len(re.findall(r"\S+", summary)),
                "imageCount": 1 if cover_url else 0,
                "extraction": "cross-source-summary",
                "originalUrl": original_url,
            }
            _apply_coverage_hints(minimal, hint)
            return minimal
    return None


async def scrape_article(
    url: str,
    include_images: bool = True,
    max_images: int = _MAX_IMAGES,
    title_hint: str | None = None,
) -> dict[str, Any]:
    await asyncio.to_thread(_assert_public_url, url)
    resolved_url = await decode_google_news_url(url)
    if resolved_url != url:
        await asyncio.to_thread(_assert_public_url, resolved_url)

    still_google_proxy = "news.google.com" in (urlparse(resolved_url).hostname or "").lower()
    loop = asyncio.get_running_loop()
    stage_cutoff = loop.time() + 24.0
    image_limit = max_images if include_images else 0
    best: dict[str, Any] | None = None

    def consider(html_text: str, final_url: str, method: str) -> bool:
        nonlocal best
        if not html_text or len(html_text) < 400:
            return False
        candidate = extract_article(html_text, final_url, image_limit)
        candidate["extraction"] = method
        if _article_words(candidate) > _article_words(best):
            best = candidate
        blocked = _article_words(candidate) < _MIN_ARTICLE_WORDS or bool(
            _PAYWALL_MARKERS.search(html_text[:200_000]) and _article_words(candidate) < 400
        )
        return not blocked

    done = False
    if not still_google_proxy:
        # Stage 1 — Fast TLS-impersonated Scrapling HTTP fetch (beats basic TLS checks)
        if SCRAPLING_AVAILABLE and loop.time() < stage_cutoff:
            try:
                final_url, html_text = await _fetch_scrapling_http(resolved_url)
                done = consider(html_text, final_url, "scrapling-http")
            except Exception:
                pass

        # Stage 2 — Direct httpx fallback
        if not done and loop.time() < stage_cutoff:
            try:
                final_url, html_text = await _fetch_fallback(resolved_url)
                done = consider(html_text, final_url, "httpx")
            except Exception:
                pass

        # Stage 3 — Stealth browser rendering (Scrapling StealthyFetcher, then Crawl4AI)
        if not done and SCRAPLING_AVAILABLE and loop.time() < stage_cutoff:
            try:
                final_url, html_text = await _fetch_scrapling_stealth(resolved_url)
                done = consider(html_text, final_url, "scrapling-stealth")
            except Exception:
                pass

        if not done and CRAWL4AI_AVAILABLE and loop.time() < stage_cutoff:
            try:
                final_url, html_text = await _fetch_crawl4ai(resolved_url)
                done = consider(html_text, final_url, "crawl4ai")
            except Exception:
                pass

        # Stage 4 — Agent-Reach web read (Exa + Jina) & direct Jina Reader
        if not done and loop.time() < stage_cutoff:
            try:
                ar_item = await asyncio.wait_for(agent_reach_web_read(resolved_url), timeout=10.0)
                if ar_item and isinstance(ar_item.get("text"), str) and len(ar_item["text"].strip()) >= 200:
                    done = consider(_reader_html(ar_item["text"], resolved_url), resolved_url, "agent-reach")
            except Exception:
                pass

        if not done and loop.time() < stage_cutoff:
            try:
                reader_url, reader_html_text = await asyncio.wait_for(_fetch_jina_reader(resolved_url), timeout=10.0)
                done = consider(reader_html_text, reader_url, "jina-reader")
            except Exception:
                pass

        # Stage 5 — Wayback Machine snapshot
        if not done and loop.time() < stage_cutoff:
            try:
                archive_url, archive_html = await asyncio.wait_for(_fetch_wayback_snapshot(resolved_url), timeout=8.0)
                done = consider(archive_html, archive_url, "wayback")
            except Exception:
                pass

    # Stage 6 — Open-access cross-source synthesis (also fast-path when Google wrapper didn't decode)
    if best is None or _article_words(best) < _MIN_ARTICLE_WORDS:
        extracted_title = str((best or {}).get("title") or "")
        usable_title = (title_hint or "").strip() or extracted_title
        if len(usable_title) < 12 or usable_title.lower() in (urlparse(resolved_url).hostname or "").lower():
            usable_title = extracted_title if len(extracted_title) >= 12 else _title_from_url(resolved_url)
        try:
            synthesized = await asyncio.wait_for(
                _synthesise_open_coverage(resolved_url, usable_title, image_limit),
                timeout=14.0,
            )
            if synthesized and _article_words(synthesized) >= _article_words(best):
                best = synthesized
        except Exception:
            pass

    if best is None or not str(best.get("text") or "").strip():
        raise ValueError("The publisher blocked access and no open coverage of that story was found.")

    best["crawl4aiAvailable"] = CRAWL4AI_AVAILABLE
    best["scraplingAvailable"] = SCRAPLING_AVAILABLE
    best["trafilaturaAvailable"] = TRAFILATURA_AVAILABLE
    if title_hint and len(str(best.get("title") or "")) < 12:
        best["title"] = title_hint.strip()[:400]
    if not include_images:
        best["images"] = []
        best["imageCount"] = 0
    best["fetchedAt"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    return best


def debug_shape(result: dict[str, Any]) -> str:
    return json.dumps(
        {
            "title": bool(result.get("title")),
            "paragraphs": len(result.get("paragraphs") or []),
            "images": result.get("imageCount", 0),
            "words": result.get("wordCount", 0),
            "extraction": result.get("extraction"),
        }
    )
