"""Tests for the upgraded Brand Forge research engine."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone

import pytest

import search
from config import (
    CATEGORY_CONFIG,
    CUSTOM_CATEGORY,
    DEFAULT_CATEGORY,
    DEFAULT_NEWSPAPER,
    NEWSPAPER_CONFIG,
    PRIORITY_CHANNEL_DOMAINS,
    SEARCH_TIMEOUT_SECONDS,
    authority_for,
    category_config,
    is_priority_domain,
    newspaper_config,
)
from scrape import extract_article
from search import (
    Candidate,
    Cluster,
    _run_search,
    canonical_url,
    cluster_matches,
    make_candidate,
    relevance_terms,
)


def test_four_newspapers_and_twenty_categories():
    assert set(NEWSPAPER_CONFIG.keys()) == {"global", "urban", "spanish", "sports"}
    non_custom = [k for k in CATEGORY_CONFIG if k != CUSTOM_CATEGORY]
    assert len(non_custom) == 20
    assert DEFAULT_NEWSPAPER == "global"
    assert DEFAULT_CATEGORY == "inmate-news"


def test_all_ten_priority_channels_configured():
    for domain in (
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
    ):
        assert domain in PRIORITY_CHANNEL_DOMAINS
        assert is_priority_domain(domain) is True
        assert authority_for(domain)[1] == 1


def test_custom_category_config_exists():
    assert CUSTOM_CATEGORY in CATEGORY_CONFIG
    cfg = CATEGORY_CONFIG[CUSTOM_CATEGORY]
    assert cfg["label"] == "Custom research"
    assert cfg["feeds"] == []
    resolved, _ = category_config("custom")
    assert resolved == CUSTOM_CATEGORY


def test_custom_topic_not_aliased_to_global():
    resolved, _ = category_config("cryptocurrency")
    assert resolved == CUSTOM_CATEGORY


def test_empty_category_falls_back_to_default():
    resolved, _ = category_config(None)
    assert resolved == DEFAULT_CATEGORY
    resolved, _ = category_config("")
    assert resolved == DEFAULT_CATEGORY
    paper, _ = newspaper_config(None)
    assert paper == DEFAULT_NEWSPAPER


def test_search_timeout_seconds_defined():
    assert SEARCH_TIMEOUT_SECONDS > 0


def _cluster(title: str, summary: str, domain: str = "nbcnews.com", url: str = "https://nbcnews.com/x") -> Cluster:
    cand = make_candidate(
        title=title,
        url=url,
        summary=summary,
        image=None,
        published=datetime.now(timezone.utc),
        via="test",
        publisher_domain=domain,
    )
    assert cand is not None
    return Cluster([cand])


def test_cluster_matches_enforces_min_matches_without_clamp():
    cluster = _cluster("Health agency approves new treatment", "health officials said", url="https://nbcnews.com/health")
    assert cluster_matches(cluster, ("health", "medical"), min_matches=2) is False
    assert cluster_matches(cluster, ("health", "medical"), min_matches=1) is True
    assert cluster_matches(cluster, (), min_matches=5) is True
    off = _cluster("Election results reshuffle parliament", "voters went to the polls", url="https://nbcnews.com/politics")
    assert cluster_matches(off, ("health", "medical"), min_matches=1) is False


def test_topical_relevance_terms():
    terms = relevance_terms("custom", "give me health news")
    assert "health" in terms


class _DummyClient:
    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False


def _health_pair() -> list[Candidate]:
    title = "Health agency approves new treatment for patients"
    summary = "The health agency said the health treatment will help patients."
    a = make_candidate(title=title, url="https://www.nbcnews.com/health/1", summary=summary, image=None, published=datetime.now(timezone.utc), via="test", publisher_domain="nbcnews.com")
    b = make_candidate(title=title, url="https://www.cnn.com/health/1", summary=summary, image=None, published=datetime.now(timezone.utc), via="test", publisher_domain="cnn.com")
    assert a and b
    return [a, b]


def _world_pair() -> list[Candidate]:
    title = "Election results reshuffle parliament after vote"
    summary = "Voters went to the polls and lawmakers will reconvene."
    a = make_candidate(title=title, url="https://www.reuters.com/politics/1", summary=summary, image=None, published=datetime.now(timezone.utc), via="test", publisher_domain="reuters.com")
    b = make_candidate(title=title, url="https://www.bbc.com/politics/1", summary=summary, image=None, published=datetime.now(timezone.utc), via="test", publisher_domain="bbc.com")
    assert a and b
    return [a, b]


def test_give_me_health_news_returns_health_without_global_pollution(monkeypatch):
    captured_feeds: list[list[str]] = []

    async def fake_ddgs(query, region, max_results):
        return _health_pair() + _world_pair()

    async def fake_bing(client, query, region):
        return []

    async def fake_google(client, query, region):
        return []

    async def fake_outlets(client, feeds):
        captured_feeds.append(list(feeds))
        return []

    async def fake_ar(query, limit=8):
        return []

    monkeypatch.setattr(search, "collect_ddgs", fake_ddgs)
    monkeypatch.setattr(search, "collect_bing_news", fake_bing)
    monkeypatch.setattr(search, "collect_google_news", fake_google)
    monkeypatch.setattr(search, "collect_outlet_feeds", fake_outlets)
    monkeypatch.setattr(search, "collect_agent_reach", fake_ar)
    monkeypatch.setattr(search.httpx, "AsyncClient", _DummyClient)

    result = asyncio.run(
        _run_search(
            query="give me health news",
            newspaper="global",
            category="custom",
            region="us-en",
            language="en",
            limit=5,
            mode="custom",
        )
    )

    assert captured_feeds == [[]]
    assert result["category"] == "custom"
    assert result["stories"]
    for story in result["stories"]:
        text = f"{story['headline']} {story['summary']}".lower()
        assert "health" in text or "medical" in text or "fitness" in text
        assert "election" not in text
    assert result["stats"]["offTopicDropped"] >= 1


def test_category_desk_merges_static_feeds_and_ranks_priority_channels_first(monkeypatch):
    captured_feeds: list[list[str]] = []
    tier2 = make_candidate(
        title="Sports league announces community youth grant program",
        url="https://www.reuters.com/sports/grant",
        summary="A national sports grant supports youth athletes across states.",
        image=None,
        published=datetime.now(timezone.utc),
        via="test",
        publisher_domain="reuters.com",
    )
    priority = make_candidate(
        title="NFL stars host uplifting community football camp for teens",
        url="https://www.tmz.com/sports/camp",
        summary="NFL players led a weekend football training camp.",
        image="https://cdn.tmz.com/camp.jpg",
        published=datetime.now(timezone.utc),
        via="test",
        publisher_domain="tmz.com",
    )
    assert tier2 and priority

    async def fake_ddgs(query, region, max_results):
        return [tier2, priority]

    async def fake_bing(client, query, region):
        return []

    async def fake_google(client, query, region):
        return []

    async def fake_outlets(client, feeds):
        captured_feeds.append(list(feeds))
        return []

    async def fake_ar(query, limit=8):
        return []

    monkeypatch.setattr(search, "collect_ddgs", fake_ddgs)
    monkeypatch.setattr(search, "collect_bing_news", fake_bing)
    monkeypatch.setattr(search, "collect_google_news", fake_google)
    monkeypatch.setattr(search, "collect_outlet_feeds", fake_outlets)
    monkeypatch.setattr(search, "collect_agent_reach", fake_ar)
    monkeypatch.setattr(search.httpx, "AsyncClient", _DummyClient)

    result = asyncio.run(
        _run_search(
            query="",
            newspaper="sports",
            category="sports",
            region="us-en",
            language="en",
            limit=10,
            mode="category_desk",
        )
    )
    assert captured_feeds and captured_feeds[0]
    assert result["stories"][0]["sourceName"] == "TMZ"
    assert result["stories"][0]["priorityChannel"] is True


def test_extract_article_captures_image_credit():
    html = """
    <html><head>
      <meta property="og:title" content="Inspiring Music Program Launches" />
      <meta property="og:site_name" content="NBC News" />
      <meta property="og:image" content="https://media.nbcnews.com/photo.jpg" />
    </head><body>
      <article>
        <h1>Inspiring Music Program Launches</h1>
        <figure>
          <img src="https://media.nbcnews.com/photo.jpg" alt="Students playing instruments" />
          <figcaption>Students gather in workshop. Photo credit: Getty Images / NBC News</figcaption>
        </figure>
        <p>A new community music initiative launched this week across multiple correctional facilities to support education and personal growth.</p>
        <p>Organizers confirmed that over two hundred participants will receive weekly mentoring and songwriting classes through the year.</p>
      </article>
    </body></html>
    """
    extracted = extract_article(html, "https://www.nbcnews.com/news/music-program")
    assert "Getty Images" in extracted["imageCredit"]
    assert extracted["coverImage"]["url"] == "https://media.nbcnews.com/photo.jpg"


def test_wayback_params_no_duplicate_filter_key():
    import inspect

    import scrape

    src = inspect.getsource(scrape._fetch_wayback_snapshot)
    assert src.count('"filter"') >= 2
    assert "params=[" in src


def test_canonical_url():
    assert canonical_url("https://www.nbcnews.com/a?utm_source=x") == canonical_url("https://www.nbcnews.com/a")


def test_pass2_waterfall_fills_to_ten_and_lazy_decodes_google_links(monkeypatch):
    decode_calls: list[str] = []

    async def fake_decode(url: str) -> str:
        decode_calls.append(url)
        return "https://www.nbcnews.com/news/prison-college-expansion"

    topics = [
        "Prison college degree cohort graduates in Ohio",
        "Apprenticeship and skilled trade workshop launches for inmates",
        "State expands digital literacy and coding labs inside facilities",
        "Reentry library partnership donates textbooks to county jails",
        "Pell Grant restoration boosts prison higher education enrollment",
        "Culinary arts certification prepares residents for hospitality careers",
        "Community college instructors mentor justice-involved students",
        "Vocational solar installation course opens at correctional center",
        "Youth mentorship and GED tutoring milestone celebrated nationwide",
        "Family literacy reading initiative connects parents behind bars",
        "Small business entrepreneurship curriculum debuts in reentry centers",
    ]

    def _cand(idx: int, domain: str, url: str | None = None) -> Candidate:
        c = make_candidate(
            title=topics[idx - 1],
            url=url or f"https://www.{domain}/story-{idx}",
            summary="Education, training, and reentry learning programs support U.S. inmates.",
            image=None,
            published=datetime.now(timezone.utc),
            via="test",
            publisher_domain=domain,
        )
        assert c is not None
        return c

    pass1_google_calls = 0

    async def fake_google(client, query, region):
        nonlocal pass1_google_calls
        pass1_google_calls += 1
        # Pass 1: return 2 priority stories (including 1 Google News proxy link);
        # Pass 2 (broad query): return 8 more Tier-2/Priority stories so we reach 10.
        if "site:" not in query and "program" in query:
            return [_cand(i, "apnews.com" if i % 2 else "cnn.com") for i in range(3, 12)]
        if pass1_google_calls == 1:
            return [
                _cand(1, "nbcnews.com", url="https://news.google.com/rss/articles/CBMiTest01"),
                _cand(2, "people.com"),
            ]
        return []

    async def fake_ddgs(query, region, max_results):
        return []

    async def fake_bing(client, query, region):
        return []

    async def fake_outlets(client, feeds):
        return []

    async def fake_ar(query, limit=8):
        return []

    monkeypatch.setattr(search, "collect_google_news", fake_google)
    monkeypatch.setattr(search, "collect_ddgs", fake_ddgs)
    monkeypatch.setattr(search, "collect_bing_news", fake_bing)
    monkeypatch.setattr(search, "collect_outlet_feeds", fake_outlets)
    monkeypatch.setattr(search, "collect_agent_reach", fake_ar)
    monkeypatch.setattr(search, "decode_google_news_url", fake_decode)
    monkeypatch.setattr(search.httpx, "AsyncClient", _DummyClient)

    result = asyncio.run(
        _run_search(
            query="",
            newspaper="global",
            category="inmate-education",
            region="us-en",
            language="en",
            limit=10,
            mode="category_desk",
        )
    )

    stories = result["stories"]
    assert len(stories) == 10
    assert decode_calls == ["https://news.google.com/rss/articles/CBMiTest01"]
    assert stories[0]["priorityChannel"] is True
    urls = {s["sourceUrl"] for s in stories}
    assert "https://www.nbcnews.com/news/prison-college-expansion" in urls


def test_spanish_newspaper_recognizes_hispanic_outlets_and_spanish_terms(monkeypatch):
    hispanic = make_candidate(
        title="Nueva ley de educación en prisión beneficia a familias latinas",
        url="https://www.telemundo.com/noticias/educacion-prision",
        summary="Programas educativos y reinserción en cárceles de Estados Unidos.",
        image=None,
        published=datetime.now(timezone.utc),
        via="test",
        publisher_domain="telemundo.com",
        newspaper="spanish",
    )
    assert hispanic is not None
    assert hispanic.priority is True

    async def fake_empty(*args, **kwargs):
        return []

    async def fake_outlets(client, feeds):
        return [hispanic]

    monkeypatch.setattr(search, "collect_ddgs", fake_empty)
    monkeypatch.setattr(search, "collect_bing_news", fake_empty)
    monkeypatch.setattr(search, "collect_google_news", fake_empty)
    monkeypatch.setattr(search, "collect_outlet_feeds", fake_outlets)
    monkeypatch.setattr(search, "collect_agent_reach", fake_empty)
    monkeypatch.setattr(search.httpx, "AsyncClient", _DummyClient)

    result = asyncio.run(
        _run_search(
            query="",
            newspaper="spanish",
            category="inmate-education",
            region="es-us",
            language="es",
            limit=10,
            mode="category_desk",
        )
    )

    assert len(result["stories"]) == 1
    assert result["stories"][0]["newspaper"] == "spanish"
    assert result["stories"][0]["priorityChannel"] is True
    assert result["stories"][0]["sourceName"] == "Telemundo"
