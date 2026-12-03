"""Tests for topic-accurate research-engine search."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone

import pytest

import search
from config import (
    CATEGORY_CONFIG,
    CUSTOM_CATEGORY,
    SEARCH_TIMEOUT_SECONDS,
    authority_for,
    category_config,
)
from search import (
    Candidate,
    Cluster,
    _run_search,
    canonical_url,
    cluster_matches,
    make_candidate,
    relevance_terms,
)


# ---------------------------------------------------------------------------
# config: no dead MAX_LIMIT, proper custom category, relaxed authority
# ---------------------------------------------------------------------------


def test_no_dead_max_limit_constant():
    import config

    assert not hasattr(config, "MAX_LIMIT")


def test_custom_category_config_exists():
    assert CUSTOM_CATEGORY in CATEGORY_CONFIG
    cfg = CATEGORY_CONFIG[CUSTOM_CATEGORY]
    assert cfg["label"] == "Custom research"
    assert cfg["feeds"] == []
    resolved, _ = category_config("custom")
    assert resolved == CUSTOM_CATEGORY


def test_custom_topic_not_aliased_to_global():
    resolved, _ = category_config("health")
    assert resolved == CUSTOM_CATEGORY
    assert resolved != "global"


def test_empty_category_falls_back_to_global():
    resolved, _ = category_config(None)
    assert resolved == "global"
    resolved, _ = category_config("")
    assert resolved == "global"


def test_authority_relaxed_for_niche_medical_regional():
    assert authority_for("reuters.com") == ("Reuters", 1)
    # reputable niche / medical / regional domains are NOT silently dropped
    assert authority_for("medscape.com") is not None
    assert authority_for("medscape.com")[1] in (3, 4)
    assert authority_for("someclinic.example") is not None
    assert authority_for("someclinic.example")[1] in (3, 4)
    assert authority_for("regionalnews.co.za") is not None
    assert authority_for("regionalnews.co.za")[1] in (3, 4)
    # no domain allow-list: unlisted hosts are not dropped, only not 'reputable'
    assert authority_for("facebook.com") is not None
    assert authority_for("reddit.com") is not None


def test_search_timeout_seconds_defined():
    assert SEARCH_TIMEOUT_SECONDS > 0


# ---------------------------------------------------------------------------
# cluster_matches: no `min(1, min_matches, len(terms))` clamp
# ---------------------------------------------------------------------------


def _cluster(title: str, summary: str, domain: str = "reuters.com", url: str = "https://reuters.com/x") -> Cluster:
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
    cluster = _cluster("Health agency approves new treatment", "health officials said", url="https://reuters.com/health")
    # one hit only; min_matches=2 must NOT be clamped down to 1
    assert cluster_matches(cluster, ("health", "medical"), min_matches=2) is False
    assert cluster_matches(cluster, ("health", "medical"), min_matches=1) is True
    # empty terms always match
    assert cluster_matches(cluster, (), min_matches=5) is True
    # off-topic cluster never matches
    off = _cluster("Election results reshuffle parliament", "voters went to the polls", url="https://reuters.com/politics")
    assert cluster_matches(off, ("health", "medical"), min_matches=1) is False


def test_topical_relevance_terms():
    terms = relevance_terms("custom", "give me health news")
    assert "health" in terms


# ---------------------------------------------------------------------------
# _run_search: category_desk vs custom; no global RSS pollution
# ---------------------------------------------------------------------------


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
    a = make_candidate(title=title, url="https://www.reuters.com/health/1", summary=summary, image=None, published=datetime.now(timezone.utc), via="test", publisher_domain="reuters.com")
    b = make_candidate(title=title, url="https://www.bbc.com/health/1", summary=summary, image=None, published=datetime.now(timezone.utc), via="test", publisher_domain="bbc.com")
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

    monkeypatch.setattr(search, "collect_ddgs", fake_ddgs)
    monkeypatch.setattr(search, "collect_bing_news", fake_bing)
    monkeypatch.setattr(search, "collect_google_news", fake_google)
    monkeypatch.setattr(search, "collect_outlet_feeds", fake_outlets)
    monkeypatch.setattr(search.httpx, "AsyncClient", _DummyClient)

    result = asyncio.run(
        _run_search(
            query="give me health news",
            category="custom",
            region="wt-wt",
            language="en",
            limit=5,
            mode="custom",
        )
    )

    # no static category / global World RSS feeds merged for a topic search
    assert captured_feeds == [[]]
    assert result["category"] == "custom"
    assert result["stories"], "expected health stories"
    for story in result["stories"]:
        text = f"{story['headline']} {story['summary']}".lower()
        assert "health" in text or "medical" in text or "healthcare" in text
        assert "election" not in text
    # off-topic world stories are dropped, never backfilled
    assert result["stats"]["offTopicDropped"] >= 1


def test_category_desk_merges_static_feeds(monkeypatch):
    captured_feeds: list[list[str]] = []

    async def fake_ddgs(query, region, max_results):
        return []

    async def fake_bing(client, query, region):
        return []

    async def fake_google(client, query, region):
        return []

    async def fake_outlets(client, feeds):
        captured_feeds.append(list(feeds))
        return []

    monkeypatch.setattr(search, "collect_ddgs", fake_ddgs)
    monkeypatch.setattr(search, "collect_bing_news", fake_bing)
    monkeypatch.setattr(search, "collect_google_news", fake_google)
    monkeypatch.setattr(search, "collect_outlet_feeds", fake_outlets)
    monkeypatch.setattr(search.httpx, "AsyncClient", _DummyClient)

    asyncio.run(
        _run_search(
            query="",
            category="global",
            region="wt-wt",
            language="en",
            limit=5,
            mode="category_desk",
        )
    )
    assert captured_feeds and captured_feeds[0], "category_desk must merge static category feeds"
    assert len(captured_feeds[0]) >= 1


def test_custom_mode_does_not_merge_static_feeds(monkeypatch):
    captured_feeds: list[list[str]] = []

    async def fake_ddgs(query, region, max_results):
        return []

    async def fake_bing(client, query, region):
        return []

    async def fake_google(client, query, region):
        return []

    async def fake_outlets(client, feeds):
        captured_feeds.append(list(feeds))
        return []

    monkeypatch.setattr(search, "collect_ddgs", fake_ddgs)
    monkeypatch.setattr(search, "collect_bing_news", fake_bing)
    monkeypatch.setattr(search, "collect_google_news", fake_google)
    monkeypatch.setattr(search, "collect_outlet_feeds", fake_outlets)
    monkeypatch.setattr(search.httpx, "AsyncClient", _DummyClient)

    asyncio.run(
        _run_search(
            query="crypto",
            category="custom",
            region="wt-wt",
            language="en",
            limit=5,
            mode="custom",
        )
    )
    assert captured_feeds == [[]]


def test_exclude_urls_deduplication(monkeypatch):
    pair = _health_pair()

    async def fake_ddgs(query, region, max_results):
        return list(pair)

    async def empty(*args, **kwargs):
        return []

    monkeypatch.setattr(search, "collect_ddgs", fake_ddgs)
    monkeypatch.setattr(search, "collect_bing_news", empty)
    monkeypatch.setattr(search, "collect_google_news", empty)
    monkeypatch.setattr(search, "collect_outlet_feeds", empty)
    monkeypatch.setattr(search.httpx, "AsyncClient", _DummyClient)

    exclude = [pair[0].url, pair[1].url]
    result = asyncio.run(
        _run_search(
            query="health",
            category="custom",
            region="wt-wt",
            language="en",
            limit=5,
            mode="custom",
            exclude_urls=exclude,
        )
    )
    assert result["stories"] == []


# ---------------------------------------------------------------------------
# scrape: no duplicate dict key
# ---------------------------------------------------------------------------


def test_wayback_params_no_duplicate_filter_key():
    import inspect

    import scrape

    src = inspect.getsource(scrape._fetch_wayback_snapshot)
    assert src.count('"filter"') >= 2  # both filters present
    # params is a list of tuples, not a dict with duplicate keys
    assert "params=[" in src
    assert '"filter": "statuscode:200"' not in src
    assert '"filter": "mimetype:text/html"' not in src


def test_canonical_url():
    assert canonical_url("https://www.reuters.com/a?utm_source=x") == canonical_url("https://www.reuters.com/a")
