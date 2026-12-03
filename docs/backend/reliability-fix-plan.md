# Reliability fix plan (prioritised)

> **This plan was written before the repair; see implementation evidence in the final report for current status.**
>
> Every item below was **planned — not implemented — at the time of writing**. The "current gap" column cites the source as it was inspected; the `src/server/textRouter/` scaffold existed on disk but was **not imported anywhere** in `src/` (grep found references only inside that directory), so it was treated as unwired and not as evidence of a fix. No npm command, test run or provider call was performed for this document. All paths are relative to the app root `E:\Branding generator\branding tool`.

## P0 — stop the failover storm and make failures honest

| # | Item | Status | Current gap (source at time of writing) | Repair intent / acceptance |
|---|---|---|---|---|
| P0-1 | **Per-provider circuit breakers and per-model availability** | **Planned** | Rotation is a single 60s per-key cooldown (`geminiRotation.ts:19`, `:214-231`); text force-reuses cooling keys (`geminiRotation.ts:172-211`); catalogue `available` is configuration-derived only (`catalog.ts:74-196`, `:234-255`). `textRouter/breaker.ts:11-63`, `:75-91` implements closed/open/half-open with jittered delays but is unwired. | Open a model-scoped breaker on quota exhaustion, a provider-scoped breaker on overload/timeouts/network, a key-scoped cooldown on rate limits. Availability must be consulted before candidate selection and updated from real outcomes. Accept: no request is sent to an open model/provider; a half-open probe is the only traffic until recovery. |
| P0-2 | **Failure classification** | **Planned** | `mapGeminiError` merges 429 quota + rate limit (`gemini.ts:77-79`) and merges 503/high demand with timeouts (`:72-85`); `isTransientGeminiError`/`shouldFailoverKey` merge both into one retryable bucket (`:216-229`); 401 and 403 share `auth` (`:87-90`); 400, 408 and network failures fall through to `error`/502 (`:101`). `textRouter/failure.ts:41-77` already defines the required taxonomy but is unwired. | Classify by status + message + headers into `QUOTA_EXHAUSTED`, `RATE_LIMITED`, `MODEL_OVERLOADED`, `AUTHENTICATION`, `BILLING_PERMISSION`, `INVALID_REQUEST`, `TIMEOUT`, `NETWORK_FAILURE`, `UNKNOWN`, with retryability and circuit scope. Accept: table rows in `llm-failover-root-cause.md` §6 all become distinguishable in runtime state and logs. |
| P0-3 | **Exponential backoff with jitter** | **Planned** | Fixed 250-500ms window and linear increments (`gemini.ts:28-29`, `:292-295`). `textRouter/breaker.ts:25-27`, `:79-81` has jittered exponential delays but is unwired. | Replace the linear pause with jittered exponential backoff bounded by class-specific caps (`breaker.ts:29-46`). Accept: consecutive failures produce increasing, non-synchronised delays; no busy loop. |
| P0-4 | **`Retry-After` handling** | **Planned** | The live Gemini path reads only `error.status` and message (`gemini.ts:188-204`, `:152-157`). `retry-after` exists only in route limiters (`turn/route.ts:113`, `retry/route.ts:37`) and the body field `retryAfter: 60` (`http.ts:47`). `textRouter/failure.ts:29-38` parses seconds and HTTP dates but is unwired. | Capture response headers in the SDK/fetch adapter, parse seconds/HTTP-date, honour the value as a minimum delay and breaker duration. Accept: a provider `Retry-After` is never overridden by a shorter local pause. |
| P0-5 | **Idempotency / dedup** | **Planned** | No request key or in-flight coalescing in `gemini.ts` or `llm.ts`. `textRouter/usage.ts:26-50`, `:31-33` implements `requestKey` + `dedupe` but is unwired. | Key by provider/model/label/prompt hash; coalesce concurrent identical calls; cache successful results within a short TTL. Accept: a retried turn cannot double-bill or duplicate a generation for the same key. |
| P0-6 | **Usage logging** | **Planned** | Rotation state holds only counts (`geminiRotation.ts:23-32`); traces record model and durations (`trace.ts:15-25`) but not provider outcome classes. `textRouter/usage.ts:13-24`, `:52-67` defines a privacy-safe JSONL event and is unwired. | Append label/correlation id/provider/model/outcome/duration/failure class; never prompt text, keys or account ids. Accept: every text invocation produces at most one usage row, including failures and deduped calls. |
| P0-7 | **Separate text router** | **Planned** | `modelRouter.ts:39-55` is a facade over one catalogue; `llm.ts:174-189` calls Gemini directly; `catalog.ts:74-196` registers optional providers that are not configured (`.env` has no Anthropic/OpenAI/Ollama names and no `CLOUDFLARE_TEXT_MODEL`). `textRouter/router.ts:31-68`, `:91-137` plus `availability.ts:22-66` exist but are unwired and would exclude image-only models (`router.ts:71`, `:51`). | Wire a real text router into `callStructured`, with genuine availability probes, candidate ordering, per-role guardrails (no silent local downgrade for complex roles), and explicit degraded reporting. Accept: a demonstrated alternate text model is exercised when configured; image-only Flux is never selected as text. |

## P1 — make evidence topical, attributed and diagnosable

| # | Item | Status | Current gap (source at time of writing) | Repair intent / acceptance |
|---|---|---|---|---|
| P1-1 | **Query planner preserving topic + market + subtopic** | **Planned** | `gapQueries` emits `${gap.dimension} evidence ${market} ${gap.dimension}` with no brief/industry/product (`research.ts:136-143`); no bird fingerprint in `categoryProfile` (`:69-108`); fish/bird collapse to identical cache keys (`agentReach.ts:128`, `web_research.py:136`). | Build queries from a structured plan carrying `brief topic`, `market`, `subtopic/product` and `dimension`; include a topic token in every expansion query and in cache keys. Accept: fish and bird runs in the same market never produce identical query strings or share a cache entry. |
| P1-2 | **Deterministic relevance scoring and re-check after fetch** | **Planned** | Search hits accepted on title/URL syntax only (`agentReach.ts:137-147`); `evidenceFromSearch` scores confidence solely by domain (`research.ts:175-193`); read pages accepted on `text.length >= 80` only (`:300`, `:322`); `covered()` is keyword-only (`:145-151`). | Add an explicit, deterministic score (topic/market/subtopic term overlap, domain trust, freshness) with a fixed threshold before ingestion **and** a second check against the fetched page before read-evidence ingestion. Accept: off-topic hits are rejected and logged as such; the same inputs yield the same score. |
| P1-3 | **Adaptive source ranking** | **Planned** | Candidates sorted by `primary` then `confidence`, both URL-derived (`research.ts:310-314`, `:188-189`, `:207`); no feedback from whether a source actually yielded usable evidence. | Rank sources by observed yield, relevance score and primary status; demote failing/off-topic domains persistently; keep an explicit exploration allowance. Accept: repeated failures from a domain stop consuming read budget while new domains are still sampled. |
| P1-4 | **Read-400 diagnostics** | **Planned** | Engine emits detailed 400/502/504 (`main.py:69-71`, `:166-181`), but `postResearch` keeps only a status string (`agentReach.ts:102`) and `webRead`'s catch returns a fixed message (`:173-175`); the research loop `void`s the error (`research.ts:328-330`). | Preserve status, engine `detail` class and a redacted reason in the `WebReadResult` error and in trace/usage rows; keep raw publisher bodies out of client responses. Accept: a 400 is distinguishable from a 502/504 in dev diagnostics and is never silently converted into "unavailable". |
| P1-5 | **Correlated IDs and safe dev diagnostics view** | **Planned** | SSE frames carry `chatId` + `turn_<uuid>` (`turn/route.ts:133-151`) but `runBrandDiscovery` receives neither (`turn.ts:957-966`); trace/evidence/dossier contracts have no ids (`trace.ts:15-25`, `types.ts:18-32`, `:67-81`, `:100-112`). | Generate one correlation id per turn and propagate it through LLM calls, research events, evidence, traces and usage rows; expose a key-free dev-only view that filters by chat/turn/correlation id. Accept: every log line and evidence record from one turn can be grouped without guesswork. |

## P2 — regression coverage and long-running jobs

| # | Item | Status | Current gap (source at time of writing) | Repair intent / acceptance |
|---|---|---|---|---|
| P2-1 | **Cross-industry / bird regressions** | **Planned** | There is an existing fish/Pakistan live test (`src/server/intelligence/__tests__/live.fishPakistan.test.ts:11-12`, `:36-39`) but `categoryProfile` has no bird branch (`research.ts:69-108`), so cross-industry contamination is unchecked. | Add deterministic tests with injected search/read doubles for fish + bird in the same market, asserting query topic retention, no cross-run cache hits, relevance thresholds and correct evidence attribution. Accept: a bird brief never retrieves fish evidence and vice versa, under interleaved execution. |
| P2-2 | **Resumability** | **Planned** | `runIterativeResearch` holds all state in local arrays (`research.ts:229-240`) and stops on cancellation (`:348`), discarding partial work; the turn has no resume token (`turn/route.ts:103-273`). | Persist a bounded job checkpoint (planned queries, consumed budget, evidence ids, correlation id) so an interrupted turn can continue without re-spending quota or duplicating reads, combined with P0-5 dedupe. Accept: after a failed/retried turn, completed stages are not re-executed and the final dossier is identical to an uninterrupted run. |

## Suggested sequencing

1. **P0-2 → P0-4 → P0-1 → P0-3 → P0-7 → P0-5/P0-6.** Classification first, because breaker scope, backoff and logging all depend on it. Wire the existing `textRouter` scaffold rather than duplicating it (`failure.ts`, `breaker.ts`, `router.ts`, `usage.ts`, `availability.ts` were present but unused).
2. **P1-5 before P1-1/P1-2**, so relevance fixes can be attributed to a run and measured; then query planner, relevance scoring, ranking and read diagnostics.
3. **P2** once the P0/P1 behaviour is observable, using regressions to lock in cross-industry isolation and resumability.

## Evidence index — files inspected

- `src/server/brandingStudio/gemini.ts` (lines 21-31, 42-54, 64-102, 127-164, 166-229, 240-331, 423-468)
- `src/server/brandingStudio/geminiRotation.ts` (lines 18-19, 23-32, 70-92, 166-245)
- `src/server/brandingStudio/http.ts` (lines 8-55)
- `src/server/brandingStudio/modelRouter.ts` (lines 1-74)
- `src/server/intelligence/catalog.ts` (lines 74-196, 202-270)
- `src/server/intelligence/llm.ts` (lines 95-233)
- `src/server/intelligence/research.ts` (lines 41-65, 69-151, 175-212, 218-374)
- `src/server/intelligence/principal.ts` (lines 191-274, 284-342)
- `src/server/intelligence/discovery.ts` (lines 136-177)
- `src/server/intelligence/types.ts` (lines 18-39, 57-81, 100-112)
- `src/server/intelligence/trace.ts` (lines 15-25, 68-95)
- `src/server/intelligence/__tests__/live.fishPakistan.test.ts` (lines 11-12, 36-39 — located by search, not otherwise modified)
- `src/server/research/agentReach.ts` (lines 90-176)
- `src/server/research/config.ts` (lines 1-13)
- `src/server/textRouter/failure.ts` (lines 1-88)
- `src/server/textRouter/breaker.ts` (lines 1-117)
- `src/server/textRouter/router.ts` (lines 1-137)
- `src/server/textRouter/usage.ts` (lines 1-72)
- `src/server/textRouter/availability.ts` (lines 1-66)
- `src/app/api/branding/chats/[id]/turn/route.ts` (lines 103-273)
- `src/app/api/branding/chats/[id]/retry/route.ts` (lines 21-38)
- `src/server/brandingStudio/studioChat/turn.ts` (lines 930-966)
- `services/research-engine/main.py` (lines 69-94, 148-181)
- `services/research-engine/web_research.py` (lines 20-28, 66-119, 122-212)
- `.env` — **variable names only**; no values read or printed
