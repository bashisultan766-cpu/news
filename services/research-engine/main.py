"""Brand Forge persistent research microservice.

Run from this directory:

    python -m uvicorn main:app --host 127.0.0.1 --port 8001

or from the app root:

    npm run research:serve

Endpoints
---------
GET  /health              liveness + scraper/discovery capabilities
GET  /api/news/categories newspapers, categories & region presets
POST /api/news/search     progressive live Top-N research
POST /api/news/scrape     full article + image source metadata
POST /api/research/search branding research web search
POST /api/research/read   branding research page reader
"""

from __future__ import annotations

import logging
import time
import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from agent_reach_bridge import AGENT_REACH_AVAILABLE
from config import (
    CATEGORY_CONFIG,
    CUSTOM_CATEGORY,
    DEFAULT_CATEGORY,
    DEFAULT_NEWSPAPER,
    NEWSPAPER_CONFIG,
    PRIORITY_CHANNEL_DOMAINS,
    REGION_PRESETS,
    SERVICE_NAME,
    SERVICE_VERSION,
    category_config,
    newspaper_config,
)
from models import ResearchReadRequest, ResearchSearchRequest, ScrapeRequest, SearchRequest
from scrape import (
    CRAWL4AI_AVAILABLE,
    DECODER_AVAILABLE,
    SCRAPLING_AVAILABLE,
    TRAFILATURA_AVAILABLE,
    debug_shape,
    scrape_article,
)
from search import cache_size, run_search
from web_research import cache_size as research_cache_size
from web_research import web_read, web_search

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger(SERVICE_NAME)

STARTED_AT = time.monotonic()
LAST_SEARCH_AT: str | None = None
LAST_SCRAPE_AT: str | None = None

app = FastAPI(
    title="Brand Forge Research Engine",
    version=SERVICE_VERSION,
    description="Persistent local news research and article extraction.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["content-type"],
)


@app.middleware("http")
async def request_id_middleware(request: Request, call_next):  # type: ignore[no-untyped-def]
    request_id = request.headers.get("x-request-id") or uuid.uuid4().hex[:16]
    request.state.request_id = request_id
    response = await call_next(request)
    response.headers["x-request-id"] = request_id
    return response


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    fields = [
        {
            "field": ".".join(str(part) for part in error.get("loc", [])),
            "message": str(error.get("msg", "invalid value"))[:200],
        }
        for error in exc.errors()[:6]
    ]
    return JSONResponse(
        status_code=400,
        content={
            "error": "Payload validation failed.",
            "code": "missing-payload" if any("missing" in field["message"] for field in fields) else "invalid-url",
            "fields": fields,
            "requestId": getattr(request.state, "request_id", "unknown"),
        },
    )


@app.exception_handler(ValueError)
async def value_error_handler(request: Request, exc: ValueError) -> JSONResponse:
    return JSONResponse(
        status_code=400,
        content={
            "error": str(exc)[:300] or "Invalid request.",
            "code": "invalid-request",
            "requestId": getattr(request.state, "request_id", "unknown"),
        },
    )


@app.exception_handler(TimeoutError)
async def timeout_handler(request: Request, exc: TimeoutError) -> JSONResponse:
    return JSONResponse(
        status_code=504,
        content={
            "error": str(exc)[:300] or "The live research timed out. Please retry.",
            "code": "timeout",
            "requestId": getattr(request.state, "request_id", "unknown"),
        },
    )


@app.get("/health")
async def health() -> dict[str, Any]:
    return {
        "ok": True,
        "service": SERVICE_NAME,
        "version": SERVICE_VERSION,
        "crawl4ai": CRAWL4AI_AVAILABLE,
        "scrapling": SCRAPLING_AVAILABLE,
        "trafilatura": TRAFILATURA_AVAILABLE,
        "googlenewsdecoder": DECODER_AVAILABLE,
        "agentReach": AGENT_REACH_AVAILABLE,
        "cacheEntries": cache_size(),
        "researchCacheEntries": research_cache_size(),
        "uptimeSeconds": round(time.monotonic() - STARTED_AT, 1),
        "lastSearchAt": LAST_SEARCH_AT,
        "lastScrapeAt": LAST_SCRAPE_AT,
    }


@app.get("/api/news/categories")
async def categories() -> dict[str, Any]:
    return {
        "newspapers": [
            {
                "id": paper_id,
                "label": config["label"],
                "region": config["region"],
                "language": config["language"],
            }
            for paper_id, config in NEWSPAPER_CONFIG.items()
        ],
        "categories": [
            {
                "id": category_id,
                "label": config["label"],
                "region": config["region"],
                "language": config["language"],
            }
            for category_id, config in CATEGORY_CONFIG.items()
            if category_id != CUSTOM_CATEGORY
        ],
        "priorityChannels": sorted(set(PRIORITY_CHANNEL_DOMAINS.values())),
        "regions": [
            {"id": region_id, "label": config["label"], "language": config["language"]}
            for region_id, config in REGION_PRESETS.items()
        ],
        "defaultNewspaper": DEFAULT_NEWSPAPER,
        "default": DEFAULT_CATEGORY,
    }


@app.post("/api/news/search")
@app.post("/search", include_in_schema=False)
async def api_search(payload: SearchRequest) -> dict[str, Any]:
    global LAST_SEARCH_AT
    started = time.monotonic()
    paper_id, _ = newspaper_config(payload.newspaper)
    category_id, _ = category_config(payload.category)
    logger.info(
        "search.start newspaper=%s category=%s region=%s query=%s",
        paper_id,
        category_id,
        payload.region or "auto",
        "custom" if payload.query else "category",
    )
    result = await run_search(
        query=payload.query,
        newspaper=paper_id,
        category=category_id,
        region=payload.region,
        language=payload.language,
        limit=payload.limit,
        fresh=payload.fresh,
        mode=payload.mode,
        sub_queries=payload.subQueries,
        exclude_urls=payload.excludeUrls,
        timeframe=payload.timeframe,
    )
    result["elapsedMs"] = round((time.monotonic() - started) * 1000)
    LAST_SEARCH_AT = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    logger.info(
        "search.done newspaper=%s category=%s stories=%s elapsed_ms=%s",
        paper_id,
        category_id,
        len(result.get("stories") or []),
        result["elapsedMs"],
    )
    return result


@app.post("/api/research/search")
@app.post("/research/search", include_in_schema=False)
async def api_research_search(payload: ResearchSearchRequest) -> dict[str, Any]:
    """Fast multi-region web/news lookup for brand research and presence checks."""
    try:
        return await web_search(
            payload.query,
            payload.region,
            payload.language,
            payload.limit,
            fresh=payload.fresh,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)[:300]) from exc
    except TimeoutError as exc:
        raise HTTPException(status_code=504, detail="The web research timed out.") from exc


@app.post("/api/research/read")
@app.post("/research/read", include_in_schema=False)
async def api_research_read(request: Request, payload: ResearchReadRequest) -> dict[str, Any]:
    """Read one public page as clean text for competitor/brand analysis."""
    req_id = getattr(request.state, "request_id", "unknown")
    try:
        return await web_read(payload.url, payload.max_chars, fresh=payload.fresh)
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail={
                "code": "invalid-read-request",
                "message": str(exc)[:300],
                "requestId": req_id,
                "url": payload.url[:300],
            },
        ) from exc
    except TimeoutError as exc:
        raise HTTPException(
            status_code=504,
            detail={"code": "timeout", "message": "The page read timed out.", "requestId": req_id},
        ) from exc
    except Exception as exc:
        logger.warning("research.read.failed type=%s request=%s", type(exc).__name__, req_id)
        raise HTTPException(
            status_code=502,
            detail={"code": "crawl-failure", "message": "That page could not be read. Try another source.", "requestId": req_id},
        ) from exc


@app.get("/api/research/cache")
async def api_research_cache() -> dict[str, Any]:
    return {"entries": research_cache_size(), "ttlSeconds": 600}


@app.post("/api/news/scrape")
@app.post("/scrape", include_in_schema=False)
async def api_scrape(payload: ScrapeRequest) -> dict[str, Any]:
    global LAST_SCRAPE_AT
    started = time.monotonic()
    logger.info("scrape.start host=%s", (payload.url or "")[:120])
    try:
        result = await scrape_article(
            payload.url,
            include_images=payload.include_images,
            max_images=payload.max_images,
            title_hint=payload.title_hint,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)[:300]) from exc
    except TimeoutError as exc:
        raise HTTPException(status_code=504, detail="The article fetch timed out.") from exc
    except Exception as exc:
        logger.warning("scrape.failed host=%s type=%s", (payload.url or "")[:120], type(exc).__name__)
        raise HTTPException(
            status_code=502,
            detail="The publisher page could not be read. Try another verified source.",
        ) from exc
    result["elapsedMs"] = round((time.monotonic() - started) * 1000)
    LAST_SCRAPE_AT = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    logger.info("scrape.done %s elapsed_ms=%s", debug_shape(result), result["elapsedMs"])
    return result


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="127.0.0.1", port=8001, reload=False)
