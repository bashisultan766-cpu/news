# Brand Forge Research Engine

Persistent local FastAPI service for regional news discovery, cross-outlet
verification and full-article/image extraction. The Next.js app talks to it at
`http://127.0.0.1:8001` instead of spawning a Python child process per search.

## Run

From the app root:

```bash
npm run research:setup     # one-time venv + dependencies (Python 3.11)
npm run research:serve     # FastAPI on 127.0.0.1:8001
npm run dev:all            # Next.js + research engine together
```

The setup script prefers Python 3.11 because `crawl4ai` does not yet publish
wheels for 3.14. If Crawl4AI is unavailable the service automatically falls
back to a hardened `httpx` + BeautifulSoup extractor, so search, verification
and scraping still work.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Liveness, Crawl4AI availability, cache count |
| `GET` | `/api/news/categories` | Category + region presets |
| `POST` | `/api/news/search` | Verified top-N stories by category/region |
| `POST` | `/api/news/scrape` | Full article, cover + inline image context |

`POST /search` and `POST /scrape` are kept as aliases for direct testing.

### Search body

```json
{
  "query": "optional custom query",
  "category": "global",
  "region": "us-en",
  "language": "en",
  "limit": 5,
  "fresh": false
}
```

Categories: `global`, `white-americans`, `arab`, `african-black`,
`spanish-latino`, `urban-culture`, `us-sports`.

Regions: `wt-wt`, `us-en`, `xa-ar`, `xa-en`, `es-es`, `es-us`, `za-en`,
`uk-en`.

### Credibility rules

1. Every candidate must resolve to a registered authority domain.
2. Headlines are clustered into stories with a token-similarity guard.
3. A story is returned only when **two independent authority domains** carry
   it. Single-source rumours, blogs, clickbait and ALL-CAPS spam are dropped.
4. Sources are ranked by tier (wire/public broadcaster > national newsroom >
   specialist), recency and image availability.

Cross-outlet corroboration is an editorial signal, not a legal fact-check. The
UI always links the original reporting and says so.

### Scrape body

```json
{ "url": "https://www.reuters.com/...", "include_images": true, "max_images": 12 }
```

Returns `title`, `byline`, `publishedAt`, `sections`, `paragraphs`, `text`,
`wordCount`, `coverImage`, and `images[]` where every image carries `alt`,
`caption`, `context` (nearest paragraph) and `paragraphIndex`.

## Notes

- Article and image URLs are SSRF-guarded (public IPs, http/https, standard
  ports, bounded redirects).
- Search results are cached for 10 minutes per category/region/query.
- No API keys are required. Outlet RSS + ddgs are free and keyless.
