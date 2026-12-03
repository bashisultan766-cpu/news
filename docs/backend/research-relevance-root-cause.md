# Research relevance root cause

> **Post-repair note.** The topic-free gap queries, unconditional acceptance of HTTP-200 results and swallowed read-400 detail described here were replaced by `queryPlanner.ts`, `relevance.ts`, `sourceRanking.ts` and structured diagnostics in `agentReach.ts` plus the FastAPI validation handler. Live evidence is in `repair-report.md`.

> Scope: source inspection only; no npm command, network call or live research run was performed. All paths are relative to the app root `E:\Branding generator\branding tool`. The fish/bird interleaving and the read-400 symptom were supplied in the brief; the mechanisms below were verified by reading source.

## 1. Topic context is lost in expansion queries

- The deterministic gap-expansion query is built at `src/server/intelligence/research.ts:136-143`. For a normal gap it evaluates to **`${gap.dimension} evidence ${market} ${gap.dimension}`** (`:140-141`); for `languages and culture` it becomes `${gap.dimension} evidence ${market} language brand naming` (`:138-139`). The `brief`, `industry`, `profile.label` and any subtopic/product are **not** arguments to `gapQueries` — its only inputs are `gaps` and `market` (`:136`).
- Gaps are fixed dimensions from `DIMENSIONS` (`research.ts:41-46`), so queries look like `"market segments evidence Pakistan market segments"`. The dimension is repeated while the subject is omitted.
- The initial deterministic queue is better but still lossy: `seedQueries` uses category hints plus market and source domains (`research.ts:123-134`). Crucially, `categoryProfile` has a fish/seafood fingerprint (`:72-77`) and sportswear, bridal, SaaS and bottled-water fingerprints (`:79-106`), but **no bird/poultry branch** — a bird brief falls through to `{ label: "general", hints: [industry || "industry overview"], sources: [] }` (`:107`). Fish gets seven concrete hints; bird gets only the raw industry string.
- The Principal Brain can override the deterministic queue through `plannedQueries` (`research.ts:37-39`, `:246-248`), and it does include the brief in its prompt (`src/server/intelligence/principal.ts:247-257`, `:288`). But that is model-generated and optional: the deterministic path runs whenever the model does not plan queries, and nothing enforces that a planned query retains the brief's subject.
- Consequence: a fish run and a bird run in the same market converge on the same generic gap queries. Because `agentReach.webSearch` keys its cache on `` `${query}|${limit}|${region}` `` (`src/server/research/agentReach.ts:128`) and the Python engine hashes query/region/language/limit (`services/research-engine/web_research.py:136`), **identical topic-free queries are identical cache keys**. One run's results can therefore be served to the other; this is the concrete mechanism behind "unrelated bird-query results" and mixed activity.

## 2. Any HTTP-200 search result is accepted as evidence with no relevance scoring

- `postResearch` treats any non-2xx as an error and otherwise returns parsed JSON unconditionally (`agentReach.ts:90-104`); it does not inspect `resultCount` or result quality.
- `webSearch` returns `{ ok: true, results, source: "live-web" }` whenever the engine replied 200 and the result objects have a non-empty title and an `http(s)` URL (`:137-147`). It filters only those two syntactic conditions (`:140`). There is no comparison against the query, brief, industry or market.
- Even a total provider failure is a 200: DDG helpers swallow all exceptions and return `[]` (`web_research.py:78-79`, `:95-96`), `web_search` passes `return_exceptions=True` and keeps only list-valued batches (`:142-151`), then returns a normal payload with `resultCount: 0` (`:170-179`). The TypeScript caller still reports `ok: true` with an empty list.
- Ingestion accepts the first six results without scoring (`research.ts:268-279`): `if (!result.ok || !result.results.length) return;` then `for (const item of result.results.slice(0, 6))`. The Principal tool path does the same (`principal.ts:298-310`).
- `evidenceFromSearch` builds a `claim` from the raw title plus snippet (`research.ts:175-192`, especially `:180`) and sets `confidence` **only** from `isPrimaryUrl(url)` — 0.78 for a government/edu/intl-style domain, 0.55 otherwise (`:188-189`, `:119-121`). There is no lexical, semantic, entity or topic relevance score anywhere in this function. A high-authority but off-topic page is ranked *above* a relevant commercial page.
- The coverage heuristic is equally topic-blind: `covered()` marks a dimension resolved if any evidence claim/support string contains any keyword from `DIMENSION_KEYWORDS` (`research.ts:145-151`, `:48-65`). Fish evidence containing the word "market" can therefore close the "market segments" gap of a bird run, and `:334` applies that to every gap.

## 3. Any URL from search is fetched with no pre-fetch relevance check

- The main read loop sorts evidence by `primary` then `confidence` and slices the top candidates (`research.ts:310-314`). Neither property encodes topic relevance (see §2), so the sort orders by domain authority only.
- Each candidate is fetched directly (`:315-332`): `read(candidate.url, …)` at `:321`, then `evidenceFromRead` at `:323`. There is no check that the page title or URL matches the brief/query before the request; the only post-fetch gate is `page.ok && page.text.length >= 80` (`:322`, `:300`).
- The official-source probe does the same for `https://<domain>/` (`research.ts:291-307`) with the same length-only gate (`:300`).
- `exploreNicheCompetitors` takes `search.results.slice(0, 3).map(result => result.url)` and reads all three with `Promise.allSettled` (`agentReach.ts:254-255`), again with no topical pre-filter. It derives trends by substring matching generic keyword lists over the fetched text (`:267-279`), so an unrelated page can contribute "minimal"/"sustainable" trends.
- `webRead` itself validates only the URL string (`web_research.py:182-187`) and returns whatever the scraper extracted (`:193-212`). It has no notion of the expected topic.

## 4. Publisher / query / provider / retrieval fields are absent from the structured result

| Layer | Fields actually present | Missing or degraded fields |
|---|---|---|
| Python search result | `title`, `url`, `snippet`, `source`, `domain`, `publishedAt`, `image`, `via` (`web_research.py:99-119`) — `via` identifies `web` vs `news` provider. | No correlation id, no retrieval timestamp on the individual hit. |
| TypeScript `WebSearchResult` / `WebReadResult` | `ok`, `results`/`url`/`title`/`text`, `source: "live-web" \| "unverified"`, optional `error` (`agentReach.ts:19-35`). | **No publisher, query, provider or retrievedAt.** `source` is an honesty label, not a retrieval record. |
| Search bridge | `webSearch` flattens each hit to `{ title, url, snippet }` only (`agentReach.ts:137-146`). | Drops `source`/`publisher`, `domain`, `publishedAt`, `via`. The `SearchResult` type in `research.ts:22` *declares* optional `publisher`/`publishedAt`, but `webSearch` never supplies them. |
| Read bridge | `webRead` keeps `finalUrl`, `title`, `text` only (`agentReach.ts:166-172`). | Drops `siteName`, `byline`, `publishedAt`, `excerpt`, `wordCount`, `extraction`, `elapsedMs` from `web_research.py:198-210`. |
| `Evidence` contract | `id`, `claim`, `kind`, `sourceTitle`, `url`, `publisher`, `publishedAt?`, `retrievedAt`, `supportingEvidence`, `confidence`, `primary`, `contradictoryEvidence`, `query` (`src/server/intelligence/types.ts:18-32`). | **No provider / retrieval-method field.** `publisher` is re-derived from the URL (`research.ts:110-117`, `:177`, `:204`), `retrievedAt` is stamped locally (`:186`, `:205`), and `query` is only the query string (`:191`, `:210`) with no query or turn id. |
| Client-facing research surface | `namingResearch.sources` projects `title`, `url`, `snippet`, `retrievedAt` (`discovery.ts:166-175`); the report adds `publisher` and `primary` only in formatted text (`discovery.ts:52-54`). | No publisher/query/provider/retrieval metadata in the structured `namingResearch` objects. |

Net effect: the provenance that *does* exist in the Python engine is discarded at the TS bridge, and what remains is URL-derived or locally stamped. There is no field that could tell a reviewer which search provider answered, when it answered, or which chat/turn/query produced the hit.

## 5. `/api/research/read` 400 details are swallowed by the generic catch

1. The engine validates and rejects an empty URL with `ValueError` (`web_research.py:184-186`); FastAPI's value-error handler returns status 400 with `{"error": str(exc)[:300]}` (`services/research-engine/main.py:69-71`), and `/api/research/read` re-raises `ValueError` as a 400 with a `detail` string (`:172-173`). Other scraper failures become a generic 502 (`:176-181`); timeouts become 504 (`:174-175`).
2. `postResearch` collapses every non-2xx into the string `Research engine returned HTTP <status>.` (`agentReach.ts:102`). The response body — including the 400 `detail` — is never read.
3. `webRead` wraps the call in a bare `catch` and returns `{ ok: false, ..., error: "Live page read was unavailable." }` (`agentReach.ts:158-175`). Even the HTTP status string from step 2 is discarded.
4. In the research loop, a thrown read error is replaced by a note `"Page read failed for <url>."` and the error object is explicitly `void`ed (`research.ts:328-330`); a non-ok page simply `continue`s (`:322`). The Principal tool path keeps only `result.error`, i.e. the already-generic string (`principal.ts:311-315`, `:336-340`).
5. Result: a 400 (bad URL / validation), a 502 (publisher unreachable) and a 504 (timeout) are indistinguishable downstream from "read was unavailable". No status, no `detail`, and no provider error survives.

## 6. Why `/health` 200 does not prove search-provider health

- `GET /health` unconditionally returns `ok: True` plus static/metadata fields (`main.py:82-94`). `crawl4ai` is the import-time boolean `CRAWL4AI_AVAILABLE` (`:39`, `:88`), not a live scrape.
- DDG availability is likewise import-time: a failed import sets `DDGS = None` (`web_research.py:20-23`), and both helpers return `[]` without contacting anything in that case (`:67-68`, `:83-84`). A DNS refusal, 403 or 502 is caught and converted to `[]` (`:78-79`, `:95-96`).
- `web_search` still returns HTTP 200 with `resultCount: 0` and `cached: false` (`:170-179`), and the search route simply returns that dict (`main.py:148-163`, `:152-159`). The Node bridge therefore sees a healthy 200 (`agentReach.ts:95-103`).
- `isResearchEngineAvailable` checks only `health.ok === true` via `/health` (`agentReach.ts:107-119`). It never calls `/api/research/search` or `/api/research/read`.
- So `/health` 200 proves only that the local FastAPI process is up, not that DDG or crawl4ai can reach the internet.

## 7. The correlation problem

- The SSE route does create an identity: `{ chatId, generation: "turn_<uuid>" }` is attached to every outgoing frame (`turn/route.ts:133-151`). That identity is used by the client to discard late frames, but it is **not** passed into the research/evidence layer.
- `runBrandDiscovery` is invoked from the turn with only `signal` and an `emit` callback (`src/server/brandingStudio/studioChat/turn.ts:957-966`); the `traceLabel` option that exists in `discovery.ts:137-145`, `:153-161` is not used here. The emitted research events carry only `detail` strings (`principal.ts:201-205`, `research.ts:242-244`) with no chat/turn id.
- `ExecutionTraceRecord` has its own independent `tr_<uuid>` (`trace.ts:15-25`, `:68-75`); `TraceEntry` has no id fields at all (`types.ts:100-112`). `Evidence` (`:18-32`), `ResearchDossierV2` (`:67-81`) and `namingResearch.sources` (`discovery.ts:166-175`) likewise have no chat/turn/query id.
- `ResearchDossierV2.queries` is a plain `string[]` (`types.ts:72`), and `gaps[].attemptedQueries` is a plain string array (`:34-39`, `research.ts:266`), so queries cannot be tied to a run.
- Combined with the shared on-disk web caches (`agentReach.ts:128`, `web_research.py:136`, and `src/server/research/cache.ts` used at `agentReach.ts:131`, `:159`), an interleaved fish run and bird run in the same market produce the same topic-free gap queries, share cached results, and leave evidence/traces with no identifying fields. The log therefore shows mixed fish/bird activity that cannot be attributed after the fact.

## Evidence index — files inspected

- `src/server/intelligence/research.ts` (lines 22, 41-46, 48-65, 69-143, 145-151, 175-212, 218-374)
- `src/server/intelligence/principal.ts` (lines 191-205, 247-274, 284-342, 355-448)
- `src/server/intelligence/discovery.ts` (lines 48-54, 136-177)
- `src/server/intelligence/types.ts` (lines 18-39, 57-81, 100-112)
- `src/server/intelligence/trace.ts` (lines 15-25, 68-95)
- `src/server/research/agentReach.ts` (lines 15-35, 76-176, 186-232, 234-293)
- `src/server/research/config.ts` (lines 1-13)
- `src/server/research/cache.ts` (referenced at `agentReach.ts:11`, `:131`, `:159`; not otherwise inspected)
- `src/server/brandingStudio/studioChat/turn.ts` (lines 930-966)
- `src/app/api/branding/chats/[id]/turn/route.ts` (lines 131-151, 166-217)
- `services/research-engine/main.py` (lines 69-94, 148-181)
- `services/research-engine/web_research.py` (lines 20-28, 66-119, 122-212)
- `services/research-engine/models.py` (lines 48-75)
