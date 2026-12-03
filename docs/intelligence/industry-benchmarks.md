# Industry Benchmarks and Acceptance Tests

## 1. Test matrix

| Test | Input | Mode | Research tool calls | Model used | Result |
|---|---|---|---|---|---|
| A | "I want to open a brand of fish in Pakistan." | **LIVE** (real engine + real Gemini) | 6 queries, 6 page reads, 2 official-domain probes, 14 evidence records, 2 primary | `gemini:gemini-3.5-flash-lite` (principal + synthesis + critic) | **Passed** — autonomous report, evidence-backed recommendation, no intake questions. See §2. |
| B | "I want to launch a premium sportswear company." | MOCK (`acceptance.test.ts`) | injected industry-specific plan and evidence | MOCK label in test output | **Passed** — distinct plan, recommendation and candidates. |
| C | "I want to open a luxury bridal boutique in Qatar." | MOCK | injected industry-specific plan and evidence | MOCK | **Passed** — distinct couture/regional angle. |
| D | "I want to build an AI SaaS business." | MOCK | injected industry-specific plan and evidence | MOCK | **Passed** — software market angle, distinct names. |
| E | "I want to start a bottled drinking water business." | MOCK | injected industry-specific plan and evidence | MOCK | **Passed** — category-distinction angle, distinct names. |

All four MOCK cases assert: unique research plans, unique recommendations, unique candidate collections, `needsIntake === false`, and at least one real tool execution in the trace. Mocks are explicitly labelled in test names and code; they are not evidence of live capability.

## 2. Live Test A — recorded evidence

Command: `BF_LIVE=1 npx vitest run src/server/intelligence/__tests__/live.fishPakistan.test.ts`

- Duration: ~24 s (last confirmed run).
- Research iterations: 2. Stopped: `budget-exhausted` (bounded, not premature 12 s deadline).
- Queries included: *"pakistan fish seafood industry market trends consumer preferences"*, *"seafood brands retail packaging pakistan"*, *"market segments evidence Pakistan market segments"*, *"cold chain evidence Pakistan cold chain"*, *"packaging evidence Pakistan packaging"*, *"food safety evidence Pakistan food safety"*.
- Source examples captured with provenance: `https://propakistani.pk/2026/11/26/only-3-of-pakistans-578-seafood-exporters-sell-value-added-products/`, `https://www.brecorder.com/news/40450929/foodag-pakistan-2026-concludes-100-mous-export-contracts-and-trade-agreements-signed`, `https://epaper.dawn.com/DetailImage.php?StoryImage=27_11_2026_009_004`, `https://fao.org/`.
- Model calls: 3 principal-role calls (understand, inspect, synthesize) plus one critic pass, all `gemini:gemini-3.5-flash-lite`. Independence: not independent — a second prompt on the same model, reported as such.
- Recommendation: phased domestic aquaculture sourcing and hygienic local retail packaging, then value-added processing for export opportunities.
- No fabricated market-size, revenue or margin claim was emitted.
- Open gaps were reported: market segments, cold chain, packaging, food safety, market gaps, languages and culture.
- Question: none. Known facts included "Market explicitly stated: Pakistan"; the model correctly did not ask for it again.

## 3. What passed and what did not

**Passed:** live iterative research with provenance; autonomous planning and tool execution; dynamic intake (no 10-question form); one evidence-backed recommendation; distinct outputs across five briefs; honest model/critic labelling; bounded retries; redacted traces; typecheck, 345 tests (3 skipped), production build.

**Not yet satisfied / honest limitations:**
- No genuinely independent critic model is configured: `BF_CRITIC_PROVIDER`/`BF_CRITIC_MODEL` are unset, so critique is a second prompt on `gemini-3.5-flash-lite`.
- No stronger reasoning model is configured; `GEMINI_FALLBACK_TEXT_MODEL` equals the primary, so fallback capability is not available.
- Only Test A was executed live. Tests B–E are mocks and do not prove live quality in those industries.
- Some evidence dimensions remained open after the bounded budget; this is reported in the output rather than filled with invented facts.
- Search result quality is inconsistent: one early live probe for official fisheries statistics returned a single irrelevant BMJ news item. Multiple queries and official-domain probes mitigate but do not eliminate this.
