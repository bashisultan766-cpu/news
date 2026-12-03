# Backend Repair Report — LLM Failover, Research Relevance, Correlation

> **Phase 2 update.** The limitation about "no alternate live text provider" below is superseded: a real Cloudflare Workers AI text provider is now configured and served structured responses during forced 429/503/504 failures. See `phase2-provider-failover-report.md`.

**Date:** 2026-11-29
**Scope:** text routing, Gemini quota handling, research relevance/topic preservation, read diagnostics, correlated logging.
**Preserved:** all chats, projects, assets, approved logos, approval gates, auth, image providers, PDF export. No source prompt was rewritten as a "learning" mechanism.

---

## 1. Root causes confirmed and repaired

| Symptom in the brief | Confirmed cause | Repair |
|---|---|---|
| Repeated `gemini.key.failover`, 429 `RESOURCE_EXHAUSTED`, 503 high demand | `gemini.ts` classified quota and overload into one retryable bucket and walked every key; no circuit breaker, no `Retry-After`, no project-level quota detection | `textRouter/failure.ts` taxonomy + `breaker.ts` per provider/model circuit with exponential backoff, jitter and `Retry-After`; quota exhaustion stops key rotation and opens a model-level breaker |
| Turn returns 200 after ~3.6 min despite provider failures | Failures were logged but never surfaced as availability state; retries were indistinguishable from progress | `TextModelUnavailableError`, 503 honest status, usage log, diagnostics view, preserved partial research state |
| 15 Gemini keys treated as model diversity | Keys are one quota pool for one model id | `catalog.ts` registers models, not keys; key count reported only as quota failover |
| Cloudflare image pool considered a text fallback | `@cf/black-forest-labs/flux-2-dev` is text-to-image only | `availability.ts` rejects image-only model ids; text providers must be configured separately with `CLOUDFLARE_TEXT_MODEL` and validated by probe |
| Search results accepted on HTTP 200 | `research.ts` inserted every result into evidence; no relevance scoring | `relevance.ts` deterministic topic/market/intent/reliability gate at search stage **and** again after content fetch |
| Queries like `"market segments evidence Pakistan market segments"` | `gapQueries()` concatenated bare dimension + market | `queryPlanner.ts` preserves business subject + category + market + subtopic in every seed and expansion query; `validateQuery` rejects topic-losing queries |
| Unrelated satellite/Tobacco/car/cotton pages in evidence | No pre-fetch or post-fetch relevance check | Both checks implemented; irrelevant results are recorded as rejected, not silently accepted |
| `/api/research/read` 400 with no detail | Node bridge caught all errors and returned a generic message | `ResearchEngineError` with failure class, sanitized body and `x-request-id`; FastAPI 400 with field-level diagnostics and request id |
| Fish and bird runs interleaved | No chat/turn/query/job ids on log lines | `observability/correlation.ts` AsyncLocalStorage + structured `[bf-correlation]` logs + safe diagnostics view |

---

## 2. Changed files

**Added**
- `src/server/textRouter/{failure,breaker,availability,router,usage}.ts`
- `src/server/textRouter/__tests__/{router,dedupe}.test.ts`
- `src/server/observability/correlation.ts`
- `src/server/research/{queryPlanner,relevance,sourceRanking}.ts`
- `src/server/research/__tests__/{queryPlanner,relevance}.test.ts`
- `src/server/intelligence/__tests__/{crossIndustry,live.birdPakistan}.test.ts`
- `src/app/api/branding/diagnostics/route.ts`
- `docs/backend/{backend-log-analysis,llm-failover-root-cause,research-relevance-root-cause,reliability-fix-plan,repair-report}.md`

**Modified**
- `src/server/brandingStudio/{geminiClient,modelRouter,nameSuggestions}.ts`, `studioChat/turn.ts`
- `src/server/intelligence/{llm,principal,critic,discovery,research,types,trace}.ts`
- `src/server/research/agentReach.ts`
- `src/server/brandingStudio/harness/agents/namingDirector.ts`
- `services/research-engine/main.py` (request-id middleware, structured 400/504)
- `.env.example` (text provider/role/budget variables)

---

## 3. Provider capability matrix (live configuration)

| Provider | Model id | Role in this workspace | Status |
|---|---|---|---|
| Gemini | `gemini-3.5-flash-lite` | principal, research, creative, critic, fast | configured; 15 keys = one quota pool |
| Gemini | `gemini-2.5-flash-image` | image primary | preserved; **not a text model** |
| Cloudflare Workers AI | `@cf/black-forest-labs/flux-2-dev` | image fallback only | preserved; **rejected as text** |
| Anthropic | none configured | opt-in text | unavailable until `ANTHROPIC_MODEL` + key |
| OpenAI-compatible | none configured | opt-in text | unavailable until `OPENAI_MODEL` + key/base URL |
| Ollama | none configured | local low-complexity only | unavailable; never silently substituted for strategy |
| Cloudflare Workers AI text | none configured | opt-in text | unavailable until `CLOUDFLARE_TEXT_MODEL` |

Verified live at `GET /api/branding/diagnostics`: engine process online (`processOnline: true`), Gemini probe available, Ollama probe unavailable (`No authorised model id configured`), breaker snapshot empty, 25 usage events and 8 correlated traces readable. The endpoint explicitly says liveness does not prove search-provider health.

---

## 4. Gemini quota diagnosis and failover demonstration

Diagnosis: 429 with `RESOURCE_EXHAUSTED`/quota language is classified `QUOTA_EXHAUSTED` (model-level circuit, no further key rotation). 429 without quota language is `RATE_LIMITED` (key cooldown, `Retry-After` honoured). 503/high demand is `MODEL_OVERLOADED` (short provider circuit). 401, 402/403, 400, 408/504 and network failure are separate classes.

Demonstration (automated, **test doubles — not a live alternate model**):
- `geminiClient.test.ts`: a quota error opens the breaker; the next call fails fast with `cooling down` and makes **zero** additional provider calls.
- `textRouter/__tests__/router.test.ts`: a rate-limited primary fails over to a second real provider adapter; quota exhaustion stops after the primary instead of trying more keys; a provider with an open breaker is skipped; Cloudflare image ids and Ollama are never selected for complex roles.
- `dedupe.test.ts`: concurrent identical calls collapse to one provider request.

**No live alternate model was demonstrated** because no secondary provider is configured. This is reported as a limitation, not disguised.

---

## 5. Search relevance benchmark

| Test | Result |
|---|---|
| `pet bird market trends Pakistan` → "Pakistan Pet Birds Health Market" | accepted (topic + market + intent) |
| Satellite internet / tobacco / automobile / GM cotton stories | rejected: `no project topic match` or `unrelated story signals` |
| Bird result evaluated against fish project | rejected (core subject check) |
| Fish result evaluated against bird project | rejected |
| Unrelated fetched content with a relevant title | rejected at content re-check |
| Authoritative `cites.org` bird/page with no market word in body | accepted (primary-source exception) |
| Six-industry plan diversity | six distinct query sets; bird set contains no fish terms, SaaS set contains no food terms |
| Query validation rejects `"market segments evidence Pakistan market segments"` and `"bird market trends in India"` | pass |

Live bird run additionally rejected **12 irrelevant search results** and recorded three search-provider failures instead of presenting them as evidence.

---

## 6. Bird-business live research result

Command: `BF_LIVE=1 npx vitest run src/server/intelligence/__tests__/live.birdPakistan.test.ts`
Input: *"I have birds. So I want to open a brand to sell birds in Pakistan."*

- Known facts extracted: **"The user has birds."**, **"The user wants to open a brand to sell birds."**, **"The target market is Pakistan."**
- Model-planned, topic-preserving queries (all contain birds and Pakistan):
  - `pet bird market trends Pakistan`
  - `legal regulations selling birds pets Pakistan`
  - `pet birds pet bird industry overview Pakistan`
  - `pet birds pet bird market segments Pakistan`
  - `pet birds captive-bred bird trade data Pakistan`
  - `pet birds pet bird market trends Pakistan`
- 2 iterations, 9 relevant evidence records, 4 full page reads, stopped `no-gaps`.
- Sources: `6wresearch.com` (pet-care market and segmentation), `strategyh.com`, `statista.com`, `petxapp.com`. **No primary government source was captured** — the legal/authority searches failed; this is reported as a gap, not filled with invented regulation.
- Failed research providers were recorded by failure class (`unavailable`) and the exact failed query; no false "research succeeded" message.
- Critic returned `revise` with concrete issues; one bounded revision pass ran.
- Final recommendation: a targeted D2C specialised avian brand using the user's existing stock, starting in urban centres with local pickup/controlled regional delivery and strict health protocols before long-distance live-animal shipping. No wild-capture recommendation was made.
- **No generic country/market/product question and no three-question questionnaire.** `criticalQuestion: null`.
- Naming (separate live test): territories `Avian Heritage`, `Feathered Companion`, `Pakistan Aviary Hub`, `Plumage & Care`; **candidate generation failed with Gemini 503 and returned zero names** — no generic fallback list was emitted. "General business 0.20 confidence" no longer appears; the brief is recognised as `pet-birds` in Pakistan.

---

## 7. Fish/bird isolation

`crossIndustry.test.ts` runs six industries with injected search doubles and asserts:
- bird evidence contains no fish/seafood/aquaculture claim;
- fish evidence contains no pet-bird/ornamental-bird claim;
- SaaS evidence contains no fish/bird/water/bridal claim;
- each evidence record carries a distinct `queryId`, each job a distinct `jobId`;
- irrelevant result URLs never enter evidence and are counted in the dossier note.

---

## 8. Automated verification

- `npm run typecheck` — pass
- `npm test` — 368 passed, 5 skipped, 0 failed (final run includes new router, planner, relevance, dedupe and cross-industry suites)
- `npm run build` — pass; `/api/branding/diagnostics` route compiled
- Live probes: `/health` with `x-request-id`; invalid read payload returns HTTP 400 with `code: invalid-url`, field detail and request id
- Live fish benchmark from the previous phase still passes with the new relevance gate.

---

## 9. Remaining limitations

1. No alternate **live** text model is configured; failover is proven with test doubles only. Add a real provider credential/model id and run a live failover benchmark before claiming production resilience.
2. `GEMINI_FALLBACK_TEXT_MODEL` still equals the primary; no second Gemini model is available.
3. Live bird authority/legal sources were not captured because those searches failed. The report must not be read as legal advice; Wildlife/CITES/livestock permits remain an open evidence gap.
4. Relevance scoring is deterministic (topic/market/intent/reliability/date). It does not use a ranking model when Gemini is unavailable — by design — so subtle relevance errors remain possible.
5. The FastAPI process was restarted to load the new validation handler; any separately deployed instance must be restarted too.
6. Usage and correlation logs are local JSON/console only; a central log sink, alerting and cost dashboards remain future work.
7. Provider quota exhaustion can still make the whole reasoning turn unavailable; the system now says so honestly and preserves state rather than fabricating a report.
