# Brand Forge — Principal AI Brain Implementation Report

**Date:** 2026-11-29
**Baseline archive:** `E:\Branding generator\backups\branding-tool-pre-change-2026-11-29.tgz`
**App root:** `E:\Branding generator\branding tool`

---

## 1. Why the previous AI behaved like a questionnaire

Confirmed in source (see `current-ai-brain-audit.md` and `root-cause-analysis.md`):

1. `harness/agents/namingDirector.ts` contained hard-coded `QUESTION_RULES` (water, bridal, sports, dental, SaaS, coffee) and a `needsIntake` early return. A broad statement such as "I want to open a mineral water brand" returned 3–4 fixed questions **before any research**.
2. `studioChat/turn.ts` forwarded that result verbatim as a numbered question list. The user had to supply market/category/positioning before research began.
3. The only "intent router" was a Gemini classifier mapping a message to fixed action branches; there was no adaptive plan, no tool execution and no evidence loop in the wired path.
4. A second naming path (`nameSuggestions.ts`) forced exactly ten names across five hard-coded archetypes.

**Fix:** broad ideas now trigger `runBrandDiscovery()` → Principal Brain with real tools. `namingDirector.ts` converts its would-be questions into documented assumptions, and no longer blocks. The user sees a research report, not a form.

## 2. Did critical agents share one weak model?

**Yes.** Every text agent except naming used `geminiClient.json()` with no `model` override, which resolves to `textModel()` — `gemini-3.5-flash-lite` from `.env`. `modelRouter.ts` existed but only changed a model *string* passed to the Gemini SDK; only `namingDirector.ts` used it, and a non-Gemini id would have been sent to Gemini and failed. `GEMINI_FALLBACK_TEXT_MODEL` equalled the primary, so no real fallback existed. Fifteen Gemini keys were quota failover, not fifteen models.

**Now:** `src/server/intelligence/catalog.ts` is the single runtime registry. `llm.ts` dispatches per provider; unavailable overrides degrade explicitly; role assignments and availability are visible at `GET /api/branding/status` → `modelCapabilities`. The legacy `modelRouter.ts` is a compatibility facade over the catalogue.

## 3. Which models are actually used now

| Role | Live model | Provider | Notes |
|---|---|---|---|
| principal / research decisions / synthesis | `gemini-3.5-flash-lite` | Gemini | Only configured text model. App-level structured tool calling. |
| creative / naming | `gemini-3.5-flash-lite` | Gemini | `BF_CREATIVE_*` can override. |
| critic | `gemini-3.5-flash-lite` | Gemini | Second prompt, **not independent**; `BF_CRITIC_*` can override to a different provider. |
| fast | `gemini-3.5-flash-lite` | Gemini | `BF_FAST_*` can override. |
| image primary | `gemini-2.5-flash-image` | Gemini | Existing infrastructure preserved. |
| image fallback | `@cf/black-forest-labs/flux-2-dev` | Cloudflare Workers AI | Existing 15-account pool preserved. |

Adapters exist for Anthropic, OpenAI-compatible, Ollama and Cloudflare text, but none are configured in this workspace. No model id is invented when configuration is absent. No claim of ChatGPT-level or frontier reasoning is made.

## 4. Agents with independent tools and contexts

- **Principal Brain** — structured tool calls executed by the runtime: `research.run`, `research.search`, `research.read`, `memory.names`; receives evidence digest, historical brand memory, tool results; emits bounded trace entries.
- **Iterative research engine** — live search, page reading, official-domain probes, gap detection, contradiction detection, cancellation and a hard resource budget.
- **Naming Director** — receives the Principal's research and recommendation, uses cross-project name memory, deterministic similarity checks and a critic role.
- **Legacy production harness** — unchanged approval gates; Logo Craft, Prompt Master, Adversarial QA, Cross-Lane Audit each keep isolated bus sessions and structured briefs.
- **Critic** — routed through its own role; honestly labelled same-model when no independent provider is configured.
- **Memory** — `brandMemory.ts` retrieves previous projects/names/patterns as context only; no automatic palette/archetype copying.

## 5. How live research is performed

The Principal emits `research.run` (or narrower search/read calls). The engine issues multiple independent queries against the existing FastAPI research service (`127.0.0.1:8001`, ddgs + crawl4ai), probes official domains, reads full pages, records evidence with provenance/confidence/primary-secondary classification, computes 16 coverage dimensions, enqueues follow-up queries for open gaps, and stops with an explicit reason under a bounded budget. Results are returned to the model for inspection before synthesis. Every action is visible as an SSE trace frame in the existing chat UI.

## 6. Pakistan fish-sector research outcome

Live benchmark (`BF_LIVE=1`, real engine and model): 2 iterations, 6 queries, 6 page reads, 14 evidence records (2 primary), stopped at budget. Sources included FAO, Dawn, Business Recorder, ProPakistani and Profit Pakistan Today. The recommendation favoured a phased domestic aquaculture/retail entry followed by value-added processing for export opportunities. Open gaps (cold chain, packaging, food safety, language/culture, market segments, market gaps) were reported honestly. No questionnaire was shown; no market size or revenue figure was invented. Full details in `autonomous-research.md` and `industry-benchmarks.md`.

## 7. Naming architecture replaced

Hard-coded archetypes + forced ten names + questionnaire were replaced by an evidence-led Naming Director: model-chosen territories, independent candidate generation, deterministic originality/suffix-cluster audit, cross-project memory filtering, weighted critic scoring, bounded ranking and persistent records. `nameSuggestions.ts` was rebuilt as a lightweight non-forcing secondary path. Legacy archetype constants remain only as display compatibility, not as a prompt requirement.

Repeated candidates are prevented by `nameMemory.ts`: exact, phonetic, stem, edit-distance and suffix similarity checks against seeded previous projects (Koraq, Zovira, Shift Metric, Raw Painter), all generated/approved names and all rejected names. A rejected name stays in history but is not reported as legally unavailable. No domain or trademark is called cleared without live evidence.

## 8. Benchmarks

- **Passed:** Test A live; Tests B–E as explicitly labelled mocks; 17 automated tests across the new intelligence modules (including known-fact guard, bounded revision, budget/cancellation, industry plan diversity, name-memory redaction); full legacy suite.
- **Not passed / not applicable:** genuine independent critic (no secondary provider configured); live tests for B–E (mocks only); complete coverage of all 16 evidence dimensions for the fish run (6 remained open at budget).
- Commands: `npm run typecheck` pass; `npm test` 345 passed / 3 skipped / 0 failed; `npm run build` pass (Next.js 16.4.6).

## 9. Capabilities requiring paid models, credentials or infrastructure

| Capability | Requirement |
|---|---|
| Stronger principal reasoning | An authorised stronger model plus `BF_PRINCIPAL_PROVIDER` / `BF_PRINCIPAL_MODEL` (and provider credentials). Gemini keys alone provide quota, not capability. |
| Genuine adversarial independence | `ANTHROPIC_API_KEY` + `ANTHROPIC_MODEL`, or `OPENAI_*`, Ollama model, or `CLOUDFLARE_TEXT_MODEL`; then `BF_CRITIC_PROVIDER` / `BF_CRITIC_MODEL`. |
| Real fallback text model | `GEMINI_FALLBACK_TEXT_MODEL` set to a *different* valid model (currently identical to primary). |
| Deeper live research | Longer budget (`BF_*`/deps budget) and a running research engine (`npm run research:serve`); reliable primary-source access. |
| Full image production | Unused Gemini/Cloudflare image quota; live quota was previously exhausted in earlier benchmarks. |
| Legal clearance | External trademark/domain registries; the app never claims legal clearance from search alone. |

## 10. Preservation, migration and rollback

- Backup archive created before all edits: `backups/branding-tool-pre-change-2026-11-29.tgz`.
- No user project, chat, asset, approved logo, name history, image provider, PDF export or approval gate was deleted. All new persistence is additive (`data/intelligence/`, `data/naming/name-memory.json` extensions).
- `modelRouter.ts` remains as a compatibility facade; existing imports and tests continue to work.
- Rollback path: restore the pre-change archive for source files only, then keep `data/` intact; or disable the new branch by replacing the `broadIdea` block in `studioChat/turn.ts` with the previous direct `runNamingDirector` call.
- Security: env access stays in `src/server/env.ts`; traces redact keys/ids; status route returns only model ids, booleans and counts; approval gates and auth middleware were not modified.
