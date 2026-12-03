"""Full-article extraction with image context.

Crawl4AI is used when its browser runtime is available; a hardened httpx +
BeautifulSoup path is the always-available fallback. Both paths feed the same
layout extractor, so the response contract never changes.

Cover image, every inline editorial image, alt text, captions and the nearest
paragraph context are returned for the News Revamp Agent's vision pass.
"""

from __future__ import annotations

import asyncio
import html as html_lib
import ipaddress
import json
import re
import socket
from datetime import datetime
from typing import Any
from urllib.parse import parse_qs, unquote, urljoin, urlparse

import feedparser
import httpx
from bs4 import BeautifulSoup, Tag
from dateutil import parser as date_parser

from config import USER_AGENT, bing_news_feed, google_news_feed, region_config

try:  # Optional search client used only by the cross-source synthesis stage.
    from ddgs import DDGS  # type: ignore
except Exception:  # pragma: no cover - depends on the local install
    try:
        from duckduckgo_search import DDGS  # type: ignore
    except Exception:
        DDGS = None  # type: ignore[assignment]

try:  # Optional heavy dependency: the fallback path stays fully functional.
    from crawl4ai import AsyncWebCrawler  # type: ignore

    CRAWL4AI_AVAILABLE = True
except Exception:  # pragma: no cover - depends on the local install
    AsyncWebCrawler = None  # type: ignore[assignment]
    CRAWL4AI_AVAILABLE = False


_HEADERS = {
    "User-Agent": USER_AGENT,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9,es;q=0.7,ar;q=0.6",
    "Cache-Control": "no-cache",
}

_MAX_HTML_BYTES = 6_000_000
_MAX_IMAGES = 12
_JUNK_TAGS = ("script", "style", "noscript", "iframe", "form", "svg", "canvas", "aside", "footer", "header", "nav")
# Match whole class tokens only: a substring match on `sidebar` also nukes
# PBS's `page__body--with-sidebar` wrapper, which holds the entire article.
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
    r"this (?:article|story) is for subscribers|you have reached your (?:article|free) limit)",
    re.I,
)
_MIN_ARTICLE_WORDS = 180
_OPEN_DOMAINS = {
    "bbc.co.uk", "bbc.com", "reuters.com", "apnews.com", "aljazeera.com",
    "france24.com", "nbcnews.com", "theguardian.com", "cnn.com", "npr.org",
}
_AGGREGATOR_DOMAINS = {"news.google.com", "msn.com", "yahoo.com", "bing.com"}
_SKIP_PARAGRAPH = re.compile(
    r"^(sign up|subscribe|advertisement|advertising|read more|related|share this|follow us|"
    r"download the app|cookie|all rights reserved|photo:|image:|getty images)",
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


async def _fetch_fallback(url: str) -> tuple[str, str]:
    current = url
    async with httpx.AsyncClient(
        headers=_HEADERS,
        timeout=httpx.Timeout(22.0, connect=6.0),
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
        result = await asyncio.wait_for(crawler.arun(url=url), timeout=38.0)
    html_text = getattr(result, "html", None)
    if not html_text or len(html_text) < 500:
        raise RuntimeError("crawl4ai returned no usable HTML")
    final_url = getattr(result, "url", None) or url
    return str(final_url), str(html_text)[:_MAX_HTML_BYTES]


# ---------------------------------------------------------------------------
# HTML layout extraction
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
        # DOM order is safer than sourceline for malformed publisher HTML.
        if before:
            previous = candidate
        elif following is None:
            following = candidate
    if previous is None or following is None:
        # Fall back to BeautifulSoup document order.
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


def _extract_paragraphs(container: Tag) -> tuple[list[dict[str, str]], list[dict[str, Any]], list[Tag], dict[int, str]]:
    paragraphs: list[dict[str, str]] = []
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
    """True when an image lives in a sidebar, footer, ad or author block."""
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


def extract_article(html_text: str, url: str, max_images: int = _MAX_IMAGES) -> dict[str, Any]:
    soup = BeautifulSoup(html_text, "html.parser")
    for tag in soup.find_all(_JUNK_TAGS):
        tag.decompose()
    for tag in list(soup.find_all(True)):
        # A parent decomposed above leaves descendant tags with attrs=None.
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
        _meta(soup, "og:title", "twitter:title")
        or (h1.get_text(" ", strip=True) if isinstance(h1, Tag) and h1.attrs is not None else "")
        or (soup.title.get_text(" ", strip=True) if isinstance(soup.title, Tag) and soup.title.attrs is not None else "")
    )
    title = re.sub(r"\s+", " ", title).strip()
    site_name = _meta(soup, "og:site_name", "application-name") or urlparse(url).hostname or ""
    byline = _meta(soup, "author", "article:author", "parsely-author")
    if not byline:
        node = soup.select_one("[rel='author'], .byline, .author")
        if isinstance(node, Tag) and node.attrs is not None:
            byline = node.get_text(" ", strip=True)[:160]
    published_raw = _meta(
        soup,
        "article:published_time",
        "datePublished",
        "og:published_time",
        "date",
    )
    published = None
    if published_raw:
        try:
            published = date_parser.parse(published_raw).isoformat()
        except (ValueError, OverflowError):
            published = None
    excerpt = _meta(soup, "og:description", "description", "twitter:description")

    container = _choose_container(soup)
    paragraphs, sections, paragraph_elements, paragraph_texts = _extract_paragraphs(container)

    cover_url = _resolve(
        _meta(soup, "og:image", "og:image:url", "twitter:image", "twitter:image:src"),
        url,
    )
    if not cover_url:
        link = soup.find("link", rel=lambda value: value and "image_src" in value)
        if isinstance(link, Tag):
            cover_url = _resolve(str(link.get("href") or ""), url)
    if not cover_url:
        # First real article-body image (never a sidebar/ad/author avatar).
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
    # A meta/body cover pointing at a logo/avatar/ad is not a cover.
    if cover_url and _BAD_IMAGE.search(cover_url):
        cover_url = ""

    # Images are extracted ONLY from inside the primary article body container
    # (`container`): related-articles sidebars, footers, ads and author
    # avatars are decomposed/filtered out and NEVER leak in from elsewhere on
    # the page. There is no whole-body fallback.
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

    if cover_url:
        for item in images:
            item["role"] = "cover" if item["url"] == cover_url else "inline"

    cover_image = next((item for item in images if item["role"] == "cover"), None)
    if cover_image is None and images:
        images[0]["role"] = "cover"
        cover_image = images[0]

    text = "\n\n".join(
        "\n\n".join(
            ([str(section["heading"])] if section.get("heading") else [])
            + [str(paragraph) for paragraph in section["paragraphs"]]
        )
        for section in sections
    ).strip()
    if not text:
        text = "\n\n".join(item["text"] for item in paragraphs).strip()

    return {
        "url": url,
        "title": title[:400],
        "siteName": site_name[:160],
        "byline": byline[:200],
        "publishedAt": published,
        "excerpt": re.sub(r"\s+", " ", excerpt).strip()[:600],
        "coverImage": cover_image,
        "images": images,
        "sections": sections,
        "paragraphs": paragraphs,
        "text": text[:60_000],
        "wordCount": len(re.findall(r"\S+", text)),
        "imageCount": len(images),
    }


def _article_words(result: dict[str, Any] | None) -> int:
    return int((result or {}).get("wordCount") or 0)


def _title_from_url(url: str) -> str:
    slug = unquote(urlparse(url).path.rstrip("/").split("/")[-1])
    return re.sub(r"[_-]+", " ", slug).strip().title()[:180] or "Publisher article"


def _reader_html(text: str, original_url: str) -> str:
    """Turn Jina Reader markdown into the HTML shape our layout extractor expects."""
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


def _rss_coverage(title: str) -> list[dict[str, str]]:
    region = region_config("wt-wt", "en", "global")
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


def _bing_coverage(query: str) -> list[dict[str, str]]:
    """Bing News RSS carries direct publisher links, unlike Google News RSS."""
    region = region_config("wt-wt", "en", "global")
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
    """Fill a missing excerpt from coverage. Images stay article-body-only."""
    if not result.get("excerpt") and hint.get("summary"):
        result["excerpt"] = hint["summary"]


async def _synthesise_open_coverage(
    original_url: str, title_hint: str, max_images: int
) -> dict[str, Any] | None:
    """Stage 4: rewrite a hard-paywalled story from open-access coverage."""
    plain = title_hint.lower().replace("’", "").replace("'", "")
    words = [word for word in re.split(r"[^a-z0-9]+", plain) if len(word) > 2]
    short = " ".join(words[:6]) or title_hint
    hints: list[dict[str, str]] = []
    hints.extend(_rss_coverage(f'"{title_hint}"' if len(title_hint) > 12 else title_hint))
    hints.extend(_bing_coverage(short))
    hints.extend(_ddgs_coverage(short))

    seen: set[str] = set()
    for hint in hints:
        link = hint["url"]
        host = (urlparse(link).hostname or "").lower().removeprefix("www.")
        if link in seen or link == original_url or host in _AGGREGATOR_DOMAINS:
            continue
        seen.add(link)

        result: dict[str, Any] | None = None
        final_url = link
        try:
            final_url, html_text = await _fetch_fallback(link)
            result = extract_article(html_text, final_url, max_images)
        except Exception:
            pass

        # A direct mirror with real article text is always preferred.
        if result and _article_words(result) >= 40:
            _apply_coverage_hints(result, hint)
            result["url"] = final_url
            result["siteName"] = result.get("siteName") or hint.get("name") or "Open coverage"
            result["extraction"] = "cross-source"
            result["originalUrl"] = original_url
            return result

        # If the mirror is thin, the verified RSS/DDGS description still gives
        # us an honest, attributed basis for the rewrite.
        if len(hint.get("summary") or "") >= 160:
            summary = hint["summary"]
            minimal: dict[str, Any] = {
                "url": final_url,
                "title": title_hint[:400],
                "siteName": hint.get("name") or host or "Open coverage",
                "byline": "",
                "publishedAt": None,
                "excerpt": summary[:600],
                "coverImage": None,
                "images": [],
                "sections": [{"heading": "", "paragraphs": [summary]}],
                "paragraphs": [{"index": 0, "text": summary}],
                "text": summary,
                "wordCount": len(re.findall(r"\S+", summary)),
                "imageCount": 0,
                "extraction": "cross-source-summary",
                "originalUrl": original_url,
            }
            if hint.get("image"):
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
    image_limit = max_images if include_images else 0
    best: dict[str, Any] | None = None
    method = "httpx"

    # Stage 1 — standard Crawl4AI/httpx extraction.
    html_text = ""
    final_url = url
    if CRAWL4AI_AVAILABLE:
        try:
            final_url, html_text = await _fetch_crawl4ai(url)
            method = "crawl4ai"
        except Exception:
            html_text = ""
    if not html_text or len(html_text) < 500:
        try:
            final_url, html_text = await _fetch_fallback(url)
            method = "httpx"
        except Exception:
            html_text = ""
    if html_text:
        candidate = extract_article(html_text, final_url, image_limit)
        candidate["extraction"] = method
        if _article_words(candidate) > _article_words(best):
            best = candidate
        blocked = _article_words(candidate) < _MIN_ARTICLE_WORDS or bool(
            _PAYWALL_MARKERS.search(html_text[:200_000]) and _article_words(candidate) < 400
        )
        if not blocked:
            best = candidate

    if best is None or _article_words(best) < _MIN_ARTICLE_WORDS:
        # Stage 2 — free Jina Reader proxy.
        try:
            reader_url, reader_html_text = await _fetch_jina_reader(url)
            candidate = extract_article(reader_html_text, reader_url, image_limit)
            candidate["extraction"] = "jina-reader"
            if _article_words(candidate) > _article_words(best):
                best = candidate
        except Exception:
            pass

    if best is None or _article_words(best) < _MIN_ARTICLE_WORDS:
        # Stage 3 — the latest usable Wayback Machine snapshot.
        try:
            archive_url, archive_html = await _fetch_wayback_snapshot(url)
            candidate = extract_article(archive_html, archive_url, image_limit)
            candidate["extraction"] = "wayback"
            if _article_words(candidate) > _article_words(best):
                best = candidate
        except Exception:
            pass

    if best is None or _article_words(best) < _MIN_ARTICLE_WORDS:
        # Stage 4 — open-access cross-source synthesis, using the RSS summary
        # and thumbnail when the mirror carries less article text.
        extracted_title = str((best or {}).get("title") or "")
        usable_title = (title_hint or "").strip() or extracted_title
        if len(usable_title) < 12 or usable_title.lower() in (urlparse(url).hostname or "").lower():
            usable_title = extracted_title if len(extracted_title) >= 12 else _title_from_url(url)
        try:
            synthesized = await _synthesise_open_coverage(url, usable_title, image_limit)
            if synthesized and _article_words(synthesized) >= _article_words(best):
                best = synthesized
        except Exception:
            pass

    if best is None or not str(best.get("text") or "").strip():
        raise ValueError("The publisher blocked access and no open coverage of that story was found.")

    best["crawl4aiAvailable"] = CRAWL4AI_AVAILABLE
    if title_hint and len(str(best.get("title") or "")) < 12:
        best["title"] = title_hint.strip()[:400]
    if not include_images:
        best["images"] = []
        best["imageCount"] = 0
    best["fetchedAt"] = datetime.utcnow().isoformat() + "Z"
    return best


def debug_shape(result: dict[str, Any]) -> str:
    """Small, log-safe summary (never dumps article copy)."""
    return json.dumps(
        {
            "title": bool(result.get("title")),
            "paragraphs": len(result.get("paragraphs") or []),
            "images": result.get("imageCount", 0),
            "words": result.get("wordCount", 0),
            "extraction": result.get("extraction"),
        }
    )
