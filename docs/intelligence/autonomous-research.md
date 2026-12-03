# Autonomous Research

## 1. Tools available to the Principal Brain

| Tool | Implementation | Capability |
|---|---|---|
| `research.run` | `runIterativeResearch` | Multi-query search, official-domain probes, full-page reads, evidence capture, gap-driven follow-up |
| `research.search` | `webSearch` via FastAPI engine | Multiple independent queries, region/limit/timeout/cancellation |
| `research.read` | `webRead` via FastAPI engine | Full page text (up to 4 000 chars), title and final URL |
| `memory.names` | `knownNames()` | Protected/rejected name history |

The engine is a local Python FastAPI service (`services/research-engine`, default `http://127.0.0.1:8001`) using DuckDuckGo search and crawl4ai page reading, with disk cache under `data/cache/`. `GET /health` was live during implementation.

## 2. Iteration and budget

- Coverage dimensions: 16 (industry overview, segments, official data, trends, regions, business models, customers, competitors, distribution, cold chain, packaging, food safety, gaps, risks, regulation, language/culture).
- Query planning is category-aware: fish/seafood, sportswear, bridal couture, AI SaaS and bottled water each produce distinct seed queries and source priorities. The Principal can replace the seed set with its own planned queries.
- Per iteration at most 4 queries (bounded concurrency 3) and 4 page reads; follow-up queries are generated only from unresolved dimensions.
- Default budget: 3 iterations, 14 queries, 10 reads, 40 evidence records, 35 s per call, 180 s total. Search evidence is capped at 60 % of the budget so page reads can still complete.
- Termination reasons are explicit: `no-gaps`, `budget-exhausted`, `cancelled`, `no-sources`, `error`. There are no short fixed deadlines that kill useful research: the old 12 s fallback in `marketResearchAgent.ts` is not used by this engine.
- Official domains are probed directly because search engines frequently miss ministry/statistics pages; a failed probe becomes a gap, not an invented claim.

## 3. Evidence contract

Every record contains: claim, classification (`VERIFIED_FACT`, `USER_PROVIDED_FACT`, `RESEARCHED_OBSERVATION`, `REASONABLE_INFERENCE`, `PROPOSED_STRATEGY`, `UNVERIFIED_CLAIM`), source title, URL, publisher, publication date when available, retrieval date, supporting excerpt, confidence, primary/secondary flag, contradictory evidence and originating query. Contradictions are detected by comparing matching numeric claims across different URLs.

The report separates evidence from assumptions; an inference is never presented as an established fact.

## 4. Live verification — fish in Pakistan

Executed with `BF_LIVE=1 npx vitest run src/server/intelligence/__tests__/live.fishPakistan.test.ts` against the real research engine and the real configured Gemini model. Recorded run:

- 2 research iterations, 6 queries, 6 page reads, **14 evidence records**, 2 primary-domain records, stopped `budget-exhausted`.
- Sources included a government/professional-body domain probe (FAO), Dawn, Business Recorder, ProPakistani and Profit Pakistan Today.
- The Principal executed `research.run` first, inspected the results, then planned portfolio/regional steps.
- Model output: two compared business models (value-added processed fish for domestic retail; traditional wet-market trading) and the recommendation: *"Establish a phased brand model that begins with domestic aquaculture sourcing and hygienic local retail packaging, then scales into value-added processing to capture export opportunities aligned with government targets and international demand."*
- No country, market or product question was asked; `criticalQuestion` was `null`.
- Remaining gaps were honestly reported: market segments, cold chain, packaging, food safety, market gaps, languages and culture. These are **unresolved evidence gaps**, not invented findings.

The test asserts real queries, valid source URLs, the 17-section report, known fact extraction and absence of questionnaire prompts. Mock acceptance tests for the other four briefs are in `acceptance.test.ts` and are explicitly labelled MOCK.

## 5. Source-priority policy

Priority domains for the fish scenario: Pakistan Marine Fisheries Department, Ministry of Maritime Affairs, Pakistan Bureau of Statistics, TDAP, provincial fisheries departments, FAO, UN Comtrade, then verified commercial competitors. Domain priority affects read order and confidence; it does not turn an unrelated page into evidence.
