# Research Capability — Forensic Audit (Phase 0)

> **Post-audit implementation note.** The audit snapshot predates the wiring of `src/server/intelligence/research.ts`. The iterative engine is now invoked by the Principal Brain's `research.run` tool and by `runBrandDiscovery()` in `studioChat/turn.ts`. See `autonomous-research.md` and `implementation-report.md` for the current pipeline and live results.

**Scope:** `src/server/research/{agentReach,config,cache,concurrency}.ts`, `services/research-engine/*`, `src/server/brandingStudio/harness/agents/{marketResearchAgent,namingDirector}.ts`, `src/server/nameChecker/*`.
**Date:** 2026-11-29. Read-only audit; no source, `.env`, `data/`, or other files were modified. Two live HTTP probes were made against the local research engine.

---

## 1. Architecture map (confirmed)

```
Brand agent (TS, Node)
  └─ agentReach.ts ──HTTP POST──> FastAPI :8001
        /api/research/search ──> web_research.web_search ──> ddgs text + ddgs news
        /api/research/read   ──> web_research.web_read   ──> scrape.article (crawl4ai, httpx fallback)
        /health              ──> liveness/capability JSON
  └─ cache.ts (file-backed TTL, data/cache)  ←→ agentReach
  └─ concurrency.ts mapBoundedSettled (bounded, order-preserving)

Separate model-owned search path (name checker only):
  nameChecker/geminiSearch.ts ──> GoogleGenAI with tools:[{googleSearch:{}}]
  nameChecker/ddg.ts          ──> keyless DuckDuckGo HTML fallback

Unwired parallel implementation:
  server/intelligence/research.ts (iterative, budgeted, evidence records)
  server/intelligence/principal.ts (LLM-emitted tool calls executed by runtime)
```

Evidence: `agentReach.ts:1–13,90–104`; `config.ts:6–12`; `services/research-engine/main.py:82–94,148–181`; `web_research.py:20–28,66–96,122–212`; `scrape.py:3–8,38–44`; `geminiSearch.ts:272,282`; `principal.ts:268–311`.

---

## 2. Search and read tools that actually exist

| Tool | Location | What it does | Result shape |
|---|---|---|---|
| `webSearch(query, opts)` | `agentReach.ts:121–151` | POST `/api/research/search` with `{query, region, language, limit}`; `limit` clamped 1–20, default 10; region default `wt-wt` | `{ok, results:[{title,url,snippet}], source:"live-web"\|"unverified", error?}` (`:19–25`) |
| `webRead(url, opts)` | `agentReach.ts:153–176` | POST `/api/research/read`, `max_chars: 8_000`; returns cleaned text truncated to 4,000 chars | `{ok,url,title,text,source,error?}` (`:27–35`) |
| `verifyBrandPresence(...)` | `agentReach.ts:186–232` | Up to 8 search queries, concurrency 5, `limit: 3` each; dedupes by URL; excludes music/video URLs (`isNonBrandMediaUrl`, `:178–184`) | `EvidenceHit[]` with `matchStrength: exact\|partial`; channels `{web, socialDirect}` |
| `exploreNicheCompetitors(...)` | `agentReach.ts:234–293` | **One** query, reads the **top 3** URLs, keyword-matches page text | `CompetitorSummary[]` + `trends2026` keyword lists |
| Engine `web_search` | `web_research.py:122–179` | `ddgs.text` + `ddgs.news` concurrently; dedupes by URL; caps at `limit` | `results[i] = {title,url,snippet,source,domain,publishedAt,image,via}` (`:99–119`) |
| Engine `web_read` | `web_research.py:182–212` | `scrape_article` with `READ_TIMEOUT_SECONDS = 45.0` | `{url,finalUrl,title,siteName,byline,publishedAt,excerpt,text,wordCount,extraction,...}` |
| Engine `/api/news/*` | `main.py:97–145,189–215` | Multi-channel news discovery, RSS, clustering, authority verification, article scraping | `stories[]` with `verification{verified,sourceCount,badge,confidence,sources}` (`search.py:739–766`) |
| Gemini Google Search grounding | `geminiSearch.ts:272,282` | Direct SDK call; only `groundingMetadata.groundingChunks` become sources (`:1–7`) | `GeminiSearchResult` with `sources`, `conflicts`, `category` |

**Important boundary (confirmed):** the authority-domain registry and two-independent-source verification (`config.py:309–414`; `search.py:672–766,854–1031`) are used by `/api/news/search`, **not** by `/api/research/search`, which is the endpoint the branding harness calls. Branding web results are raw `ddgs` text/news rows normalised by `_result()` (`web_research.py:99–119`); they are not authority-scored.

---

## 3. Query counts per flow (confirmed)

| Flow | Queries | Reads | Source |
|---|---|---|---|
| `marketResearch()` | 1 synthesized Gemini call + `exploreNicheCompetitors` **1** query (`limit: 5`) | Top **3** URLs | `marketResearchAgent.ts:261–300`; `agentReach.ts:242–255` |
| `researchNaming()` | **2** hard-coded query templates (`limit: 6`, `timeoutMs: 12_000`) | 0 (snippets only) | `namingDirector.ts:203–226` |
| `verifyBrandPresence()` | Up to **8** (`limit: 3`, concurrency 5) | 0 | `agentReach.ts:193–206` |
| Name check web stage | Gemini grounding first; on failure up to **5** DDG queries | 0 | `nameChecker/orchestrator.ts:421–553` |
| Name check other stages | RDAP per TLD + DNS fallback; GitHub/npm/PyPI; presence stage | 0 | `nameChecker/orchestrator.ts:348–418,555–628` |
| Unwired iterative engine | Budget default **14** queries / **10** reads / **3** iterations | up to 10 | `intelligence/types.ts:57–65`; `intelligence/research.ts:246–318` |

Note: `marketResearchAgent.ts:261–265` documents why there is only one model call: "Three parallel Google Search grounded calls burned 45 key attempts (429) before the brand strategy stages even started". This is a **documented code rationale**, not a measured benchmark from this audit.

---

## 4. Timeouts and deadline fallback (confirmed values)

| Layer | Value | Citation |
|---|---|---|
| Gemini text/JSON default | 90,000 ms | `gemini.ts:24,440` |
| Market research deadline | 12,000 ms | `marketResearchAgent.ts:30` |
| `withDeadline` fallback | `Promise.race(promise, timer)` → supplied fallback; timer is `unref()`-ed and cleared | `marketResearchAgent.ts:32–42` |
| Market research fallback value | `inferredAngle(profile)` — **empty competitors/trends/cliches**, `grounded: false` | `marketResearchAgent.ts:56–66,340–343` |
| Naming search per query | 12,000 ms | `namingDirector.ts:210–211` |
| `agentReach` default search timeout | 12,000 ms | `agentReach.ts:17,99` |
| `agentReach` page read | minimum 45,000 ms (raises caller's value) | `agentReach.ts:159–165` |
| Health probe | 4,000 ms | `agentReach.ts:106–119` |
| Engine web_search DDGS client | 12 s; `asyncio.wait_for` 14 s for news search | `web_research.py:66–96`; `search.py:331–357` |
| Engine web_read | 45.0 s | `web_research.py:28,194–197` |
| Engine news search | 28 s base, up to 70 s by limit | `config.py:19`; `search.py:1060–1075` |
| Name-check Gemini grounding | 20,000 ms | `geminiSearch.ts:16` |
| Name-check DDG fallback | 8,000 ms | `ddg.ts:12` |
| Image generation | `IMAGE_TIMEOUT_MS ?? 35_000` | `providerRegistry.ts:39–50` |

**Honesty behaviour on timeout:** `webSearch` returns `source: "unverified"` with error `"Live web search was unavailable."` (`agentReach.ts:148–150`); `webRead` returns empty text with `"unverified"` (`:173–175`). Market research marks its caveat "Every finding here is model-derived (inferred), not verified market data." when no live source exists (`marketResearchAgent.ts:369–371`). Name-check failures downgrade to `NEEDS VERIFICATION` rather than "clear" (`nameChecker/orchestrator.ts:9–11`).

---

## 5. One-shot vs iterative (confirmed)

**Wired pipeline: one-shot.**
- `runResearch()` is a **single** `client.json()` call that synthesises competitors, trends and clichés into one JSON object (`marketResearchAgent.ts:261–300`). The prompt explicitly says "Do not call any live search tool: the evidence above is already supplied" (`:286`) and returns `grounded: false` (`:298–299`).
- `marketResearch()` runs one bounded explorer plus one bounded synthesis call in `Promise.allSettled`, with both wrapped in `withDeadline` (`marketResearchAgent.ts:311–343`).
- Competitor exploration is one query + three reads with keyword-list extraction only (`agentReach.ts:242–280`). There is no gap analysis, no follow-up query, no contradiction check.

**Unwired iterative implementation exists.**
`src/server/intelligence/research.ts:218–345` runs a bounded queue (max 3 iterations), reads primary sources first, computes 16 coverage dimensions (`research.ts:41–46`), resolves gaps, enqueues follow-up gap queries (`:136–143,306–318`), detects conflicting numeric claims (`:153–173`), and stops with an explicit reason (`no-gaps`/`budget-exhausted`/`cancelled`/`no-sources`, `:320–321`). It has no callers in `src/` (repository search).

---

## 6. Evidence fields, provenance and source classification

### What the wired research bridge records
- `WebSearchResult`: `title`, `url`, `snippet`, `source`, `error` (`agentReach.ts:19–25`).
- `WebReadResult`: `url`, `title`, `text`, `source`, `error` (`:27–35`).
- `EvidenceHit`: `url`, `title`, `snippet`, `matchStrength` (`:37–43`).
- `CompetitorSummary`: `name`, `url`, `description`, `proofUrls`, optional `visualTrends`/`packagingTrends` (`:57–65`).
- `NamingResearchSource` adds `retrievedAt` (`namingDirector.ts:28–30`); `verifiedFindings` are literal `"title — url"` strings (`:231`).
- Market dossier entries carry `source: "live-web" | "inferred"` and a `caveat` string (`marketResearchAgent.ts:187–241,369–371`).

### What is missing from the wired bridge
No structured evidence record in these types has `claim`, `confidence`, `publisher`, `publishedAt`, `primary`, `contradictoryEvidence`, or `kind`. Confirmed by reading the type declarations above. Trend "evidence" is a keyword presence check against hard-coded word lists (`agentReach.ts:268–271`) — not a claim with provenance.

### What exists but is unwired
`intelligence/types.ts:10–32` defines `ClaimKind` (`VERIFIED_FACT`, `USER_PROVIDED_FACT`, `RESEARCHED_OBSERVATION`, `REASONABLE_INFERENCE`, `PROPOSED_STRATEGY`, `UNVERIFIED_CLAIM`) and an `Evidence` record with `id`, `claim`, `kind`, `sourceTitle`, `url`, `publisher`, `publishedAt`, `retrievedAt`, `supportingEvidence`, `confidence`, `primary`, `contradictoryEvidence`, `query`. `intelligence/research.ts:175–212` populates it with confidence `0.78/0.55` for search hits and `0.88/0.66` for page reads. `evidenceDigest()` renders classification, publisher, primary/secondary and confidence into prompts (`intelligence/research.ts:348–356`). **None of this is imported by the branding pipeline.**

### Source classification rules that are wired
- `agentReach`: `source` is `"live-web"` on success, `"unverified"` on catch (`agentReach.ts:147–150,166–175`).
- `marketResearchAgent`: live competitors require `ok`, an http(s) proof URL and no explicit unverified marker (`marketResearchAgent.ts:133–155`); model-only names are promoted to `live-web` only if a live source exists (`:187–241`); trends/clichés are tagged via `mergeTagged` (`:223–241`).
- `nameMemory`: rejected names keep `STATUS_RANK.rejected = 0` and are excluded from conflict checks (`nameMemory.ts:38,214–228,263–284`), so a rejected name does **not** claim legal unavailability. Confirmed.
- `nameChecker`: verdicts are `clear`/`taken`/needs-verification (`nameChecker/orchestrator.ts:9–11,683–693`); `.pk` domains stay unverified without RDAP/proof (`:213–219`).
- `service`: authority tiers 1–3 and two-source corroboration (`config.py:309–414`; `search.py:739–766`) apply to `/api/news/search` only, as noted in §2.

---

## 7. Caching (confirmed)

- Node side: `research/cache.ts:17–21` builds a namespaced SHA-256 filename under `researchCacheDir()`; `cache.ts:23–34` checks TTL; `cache.ts:36–46` writes atomically (temp → rename) and never blocks on cache failure; `cached()` is read-through (`:48–59`).
- Directory: `data/cache` by default, overridable by `RESEARCH_CACHE_DIR` (`research/config.ts:10–12`). No such variable in `.env` (name scan).
- TTLs: search 10 min, read 30 min (`agentReach.ts:15–16`). Cache keys include query+limit+region (`:128`) and URL (`:159`).
- Python side: in-memory TTL 600 s, max 200 entries (`web_research.py:25–26,41–63`); engine reports cache counts on `/health` and `/api/research/cache` (`main.py:82–94,184–186`).
- Name-check reports: 10 min when `clear`, 2 min otherwise, memory + cross-restart file cache (`nameChecker/orchestrator.ts:61–68,325–336,742–747`).
- Naming memory is separate from research caching: persistent JSON with 800-record cap (`nameMemory.ts:36–52,164–181`).

---

## 8. Live service health and observed search quality

Two live probes were issued during this audit (read-only):

1. `GET http://127.0.0.1:8001/health` returned:
   `{"ok":true,"service":"brand-forge-research-engine","version":"1.0.0","crawl4ai":true,"cacheEntries":0,"researchCacheEntries":93,"uptimeSeconds":4041.8,"lastSearchAt":null,"lastScrapeAt":null}`
   → The service was **live** and crawl4ai was available at audit time. This matches the endpoint contract at `main.py:82–94`.

2. `POST http://127.0.0.1:8001/api/research/search` with `{"query":"Pakistan Marine Fisheries Department fisheries statistics","region":"wt-wt","language":"en","limit":5}` returned `resultCount: 1`, `cached: true`, with a single result titled **"Critical condition: what are we doing about nuclear war?"** (`bmj.com`, via `news`). This is **observed evidence** that one unfiltered `ddgs` query can return irrelevant material. The audit does **not** generalise this single observation into a statistical claim; it is recorded as one observed data point supporting the "single-query search is unreliable" concern.

Note the response was served from the engine's in-memory cache (`cached: true`; `web_research.py:136–139`), which is expected given `researchCacheEntries: 93`.

---

## 9. Can the principal agent call tools itself?

**In the wired product: No.**
- A user turn is classified by the intent router and dispatched by fixed action branches (`studioChat/turn.ts:856–883`).
- Brand production is a fixed, sequential three-stage chain (`orchestrator.ts:577–632`); naming is a fixed A→E round sequence (`namingDirector.ts:420–597`).
- `GeminiClient.json()` has a `webSearch` flag (`geminiClient.ts:33,67`), but no branding harness agent sets it (repository search found `webSearch: true` only in `intelligence/llm.ts:184`; `marketResearchAgent.ts:286` explicitly forbids tool calls).
- `namingDirector` calls `webSearch` as a **TypeScript function chosen by the developer** (`namingDirector.ts:203–211`), not as a model-emitted tool call.
- The market-research model is told not to call tools (`marketResearchAgent.ts:286`).

**An unwired implementation can.** `intelligence/principal.ts:187–321` loops up to `maxSteps` (5) and `maxToolExecutions` (2): the model emits structured `toolCalls` (`parseDecision`, `:55–77`), the runtime executes `research.run`, `research.search`, `research.read`, or `memory.names` (`:268–311`), and results are fed back into the next decision prompt (`:225–227,242–249`). A known-fact guard suppresses questions already answered (`:165–172,362–365`). Repository search shows no importer of this module.

---

## Evidence index (files inspected for this audit)

- `src/server/research/agentReach.ts`, `config.ts`, `cache.ts`, `concurrency.ts`
- `services/research-engine/main.py`, `config.py`, `search.py`, `web_research.py`, `scrape.py`, `models.py`
- `src/server/brandingStudio/harness/agents/marketResearchAgent.ts`, `namingDirector.ts`
- `src/server/nameChecker/index.ts`, `orchestrator.ts`, `geminiSearch.ts`, `ddg.ts`
- `src/server/naming/nameMemory.ts`
- `src/server/brandingStudio/geminiClient.ts`, `gemini.ts`, `studioChat/turn.ts`, `harness/orchestrator.ts`
- `src/server/intelligence/{principal,research,types,llm}.ts`
- Live probes: `GET /health` and `POST /api/research/search` against `http://127.0.0.1:8001`
