# Root-Cause Analysis — Why the Product Behaved Like a Questionnaire (Phase 0)

> **Post-audit implementation note.** The "no callers / unwired" observations were true of the audit snapshot only. The Principal Brain and iterative research engine are now wired into the broad-business-discovery path in `studioChat/turn.ts`, and the questionnaire early-return was removed from `namingDirector.ts`. See `implementation-report.md`.

**Date:** 2026-11-29. **Method:** read-only source inspection plus two live HTTP probes of the local research engine. No file outside `docs/intelligence/` was modified. No npm command was run.

**Labelling rule:** *Confirmed* = directly visible in cited code/lines. *Hypothesis* = plausible but unmeasured. *Documented rationale* = a reason written in a code comment, reported as what the code says, not as proven causation.

---

## 1. Summary of confirmed root causes

| Symptom | Confirmed root cause | Primary evidence |
|---|---|---|
| Chat asks 3–4 scripted questions before doing anything | Six hard-coded industry `QUESTION_RULES` + 3 defaults, capped at 4; `needsIntake` returns before research | `namingDirector.ts:84–151,386–404`; `turn.ts:926–978` |
| Same reasoning quality for every role | One configured text model; role overrides present but unset; only two call sites use the router and both resolve to the base | `gemini.ts:21,42–44`; `.env:33–34`; `modelRouter.ts:30–37,48–61`; `namingDirector.ts:14,415–416` |
| Research is a summary, not an investigation | One ungrounded synthesis call; one competitor query + top 3 URL reads; no evidence schema in the wired path | `marketResearchAgent.ts:261–300,311–341`; `agentReach.ts:234–293` |
| No autonomous plan / tool loop in the product | Fixed intent→action dispatch and fixed stage sequences; the only real tool-loop implementation has no callers | `turn.ts:856–883`; `orchestrator.ts:577–632`; `principal.ts:187–321` |
| Naming sometimes looks like a fixed menu | A second naming API path forces exactly 10 names across five hard-coded archetypes | `nameSuggestions.ts:65–102`; `types.ts:286–292`; `names/suggest/route.ts:40` |
| Weak traceability in the UI | Trace events carry stage/label/status/detail only — no model, tool, evidence or token fields | `harnessTypes.ts:106–120`; `useChatStudio.ts:378–391`; `Composer.tsx:94–115` |

---

## 2. Root cause 1 — the questionnaire

### Confirmed mechanism

1. `namingDirector.ts:84–140` defines six regex-matched industries (water, bridal couture, sportswear, healthcare, SaaS, coffee), each with 3–4 **literal question strings**. `DEFAULT_QUESTIONS` adds three more (`:142–146`). `intakeQuestionsFor()` returns the first matching set (or defaults) and slices to four (`:148–151`).
2. `buildBusinessUnderstanding()` detects the industry by running those same regexes over the message + profile, then labels answers as "verified facts" and inference as "assumptions" (`:153–188`).
3. `runNamingDirector()` returns early when the message matches a broad "I want / would like / plan…" pattern, contains no explicit name-request words, has pending questions, and has no answers or assumption-acceptance (`:386–404`). The returned `research` object literally says: `"Research deferred until intake answers are supplied."` (`:400`). **No LLM call and no web call happen on that branch.**
4. `turn.ts:926–940` handles naming actions: it reads `chat.namingIntake`, maps free-text answers onto the pending question ids, and defaults to stuffing the entire message into the first question's answer if nothing parses (`:939`). When `director.needsIntake`, `turn.ts:962–977` renders the numbered questions and stops the turn.
5. Research runs only on the following turn, after `answers` or `acceptAssumptions` are supplied (`namingDirector.ts:405–412`).

**Conclusion (confirmed):** the "questionnaire" is deterministic control flow, not a model deciding to ask. The LLM is not consulted about whether a question is necessary; it is not even called on the intake branch.

### Secondary fixed-output path (confirmed)
Independently of the director, `POST /api/branding/names/suggest` uses a fixed prompt that says "Return exactly 10 original, distinctive brand names" and "Cover all five agency archetypes with two names each" (`nameSuggestions.ts:65–82`), and `parseSuggestions()` rejects a response unless it has 10 names across five recognized archetypes (`:44–63,93–102`). The archetypes are the constant `NAME_ARCHETYPES` (`types.ts:286–292`). This path is a second, separate source of fixed, menu-like naming output.

### Hypothesis (not measured)
H1: The hard-coded question sets were introduced as a safety measure against invented product claims — the same file contains `UNSUBSTANTIATED_CLAIMS` regexes for glacial/volcanic/mineral/certified claims (`namingDirector.ts:239–250`). This is consistent with the code but no design document was inspected, so it is not asserted as the reason.

---

## 3. Root cause 2 — one model for every reasoning role

### Confirmed facts

- `DEFAULT_TEXT_MODEL = "gemini-3.5-flash-lite"` and `textModel()` reads `GEMINI_TEXT_MODEL`/`GEMINI_MODEL` (`gemini.ts:21,42–44`); `.env:33` sets `gemini-3.5-flash-lite`.
- `GEMINI_FALLBACK_TEXT_MODEL` equals the primary (`.env:34`), so `fallbackTextModel()` returns `undefined` and the cross-model retry is disabled (`gemini.ts:50–54,311–329`).
- `modelRouter.ts` declares six roles and six override env names (`:14–20,30–37`) but returns only a model string with `provider: "gemini"` hard-coded (`:48–61`). None of those override names exists in `.env` (name-only scan).
- `modelForRole` is imported by one file only: `namingDirector.ts:14`, called at `:415–416` for creative and critic. All other agents call `client.json()` with no `model` field (call sites enumerated in `model-routing-audit.md` §5). Even the two routed roles resolve to the base model because their overrides are unset.
- Any override is forwarded as `model:` into `generateJson` (`geminiClient.ts:68`; `gemini.ts:427`) and then into `GoogleGenAI.models.generateContent` (`gemini.ts:183–187`). Non-Gemini ids would not be dispatched elsewhere.
- The documented rationale for dropping multi-call grounded research is quota pressure: "Three parallel Google Search grounded calls burned 45 key attempts (429) before the brand strategy stages even started" (`marketResearchAgent.ts:261–265`).

### Assessment
The system is **single-engine by configuration**, not by missing code: the router exists, but its configuration is empty and its output is not a provider dispatch. The 15 Gemini keys (`GEMINI_API_KEY`, `_2`…`_15`, `.env:7–21`) and 15 Cloudflare tokens (`.env:38–83`) are credential pools for failover (`gemini.ts:166–205`; `modelRouter.ts:84`), not distinct models. Calling the shared model "weak" is a **product judgement**; this audit did not run a quality benchmark, and no measured quality delta is claimed.

### Hypothesis (not measured)
H2: Using one lite-tier model for router, research synthesis, strategy, naming, prompt engineering and criticism reduces the quality of strategic judgement and self-critique, because none of those roles gets a stronger reasoning engine. No A/B test or eval was run here, so this remains a hypothesis.

---

## 4. Root cause 3 — shallow research

### Confirmed mechanism
- `runResearch()` deliberately performs **one** structured Gemini call for all three angles (`marketResearchAgent.ts:261–300`). The prompt tells the model not to use live search (`:286`) and the code returns `grounded: false` (`:298–299`).
- Live evidence comes from `exploreNicheCompetitors()`: **one** query (`limit: 5`) and the **top three** URLs (`agentReach.ts:242–255`). "Trends" are detected by checking static keyword lists in page text (`:268–271`).
- Everything is wrapped in a 12-second race that falls back to `inferredAngle()` with **empty** competitors, trends and clichés (`marketResearchAgent.ts:30–42,56–66,321–343`).
- The model sees only a digest clamped to 2,500 characters and six competitors (`marketResearchAgent.ts:27–28,157–180`), not raw sources with provenance.
- The wired result types have no `claim`, `confidence`, `publisher`, `primary` or `contradictions` fields (`agentReach.ts:19–74`); provenance is limited to a URL and a `live-web`/`inferred` tag (`marketResearchAgent.ts:187–241`).
- Live observation: a single query for "Pakistan Marine Fisheries Department fisheries statistics" returned **one irrelevant BMJ nuclear-war article** (`resultCount: 1`, `cached: true`). The service itself was healthy (`{"ok":true,"service":"brand-forge-research-engine",...}`). Full payload is recorded in `research-capability-audit.md` §8.

### Documented rationale (what the code says)
The one-call design was chosen to avoid exhausting the key pool with three parallel grounded calls (`marketResearchAgent.ts:261–265`). That is a quota-management rationale; it is not evidence that the resulting research quality is sufficient.

### Hypothesis (not measured)
H3: Because no authority filtering is applied on `/api/research/search` (authority tiers live in `/api/news/search`, `config.py:309–414`; `search.py:672–766`), the single-query results can be topical noise. The live probe is one observed instance consistent with this, not a frequency estimate.

---

## 5. Root cause 4 — no autonomous planning loop in the product

### Confirmed mechanism
- `turn.ts:856–879` gets one LLM classification and then selects a hard-coded action branch. Conversational actions call one chat agent (`turn.ts:883–908`); naming calls a fixed round sequence (`namingDirector.ts:420–597`); production calls fixed orchestrator stages.
- `identitySystem()` runs market research → strategist → identity architect in a fixed order with no conditional replanning (`orchestrator.ts:577–632`). Stage approval is enforced deterministically before routing (`turn.ts:692–850`).
- `GeminiClient.json()` supports a `webSearch` flag (`geminiClient.ts:33,67`), but no branding harness agent sets it; `marketResearchAgent.ts:286` explicitly instructs the model not to call search tools.
- `namingDirector` uses `webSearch` as a developer-chosen TypeScript function (`namingDirector.ts:203–211`), not a model-emitted tool call.
- A genuine loop exists in `intelligence/principal.ts:187–321`: decide → emit tool calls → runtime executes `research.run`/`research.search`/`research.read`/`memory.names` (`:268–311`) → inspect results on the next step (`:225–249`) → synthesize (`:323–359`). A known-fact guard prevents re-asking answered questions (`:165–172,362–365`). **No file in `src/` imports this module** (repository search). The iterative research engine it depends on (`intelligence/research.ts:218–345`) is likewise unwired.

### Conclusion (confirmed)
The missing planning loop is a **wiring gap**, not an absent implementation: the runtime and contracts already exist in `src/server/intelligence/` but are outside the live chat request path.

---

## 6. Confirmed vs hypothesis — explicit separation

**Confirmed (code-level):**
1. QUESTION_RULES is static and gates research (`namingDirector.ts:84–151,386–404`; `turn.ts:926–978`).
2. All live text calls resolve to `gemini-3.5-flash-lite`; role overrides are unset and provider dispatch does not exist (`gemini.ts:21,42–44,183–187`; `modelRouter.ts:30–61`; `.env:33–34`).
3. Market research is one ungrounded call plus one competitor query/top-3 reads with a 12 s fallback (`marketResearchAgent.ts:261–300,311–341`; `agentReach.ts:234–293`).
4. The wired research result types lack claim-level evidence fields (`agentReach.ts:19–74`); the evidence-classified implementation is unwired (`intelligence/types.ts:10–32`).
5. The product dispatch is fixed-action; the tool-loop implementation has no callers (`turn.ts:856–883`; `orchestrator.ts:577–632`; `principal.ts:187–321`).
6. A second naming path forces 10 names × 5 archetypes (`nameSuggestions.ts:65–102`; `types.ts:286–292`).
7. UI traces do not carry model/tool/evidence data (`harnessTypes.ts:106–120`).
8. The local research engine was live and one observed search returned one irrelevant result (live probes, §4 and §8 of the research audit).

**Hypotheses (not measured):**
- H1: The question gate was motivated by claim-safety concerns.
- H2: A single lite-tier model degrades strategic reasoning and self-critique.
- H3: Lack of authority filtering on `/api/research/search` systematically degrades result relevance.
- H4: The 2,500-character digest and critic prompt without research sources cause weaker naming/critique. None of these was benchmarked in this audit.

---

## 7. Prioritized remediation (aligned with the planned rebuild)

The ordering below follows dependency: an orchestrator cannot plan well without tool results, tools cannot be trusted without evidence classification, and none of it is verifiable without traces.

### P0 — Wire the principal orchestrator with a real tool loop
- **Action:** Make `runPrincipalBrain()` (`intelligence/principal.ts:187–321`) the owner of consultation/discovery turns; replace the fixed `routeIntent`→action dispatch for those turns while keeping the staged approval gates at `turn.ts:692–850` intact.
- **Reuse:** decision/synthesis parsing, tool allow-list and known-fact guard already exist (`:40–42,55–77,165–172,268–311`).
- **Acceptance:** a turn produces a trace showing plan → tool execution → inspection → synthesis, and a failed tool never becomes a successful claim.

### P1 — Evidence classification and provenance on every claim
- **Action:** Adopt `ClaimKind`/`Evidence` (`intelligence/types.ts:10–32`) as the contract between research and all downstream agents; render through `evidenceDigest()` (`intelligence/research.ts:348–356`).
- **Acceptance:** every non-trivial statement in a recommendation is traceable to a URL, publisher, retrieval time, confidence and primary/secondary flag, or is labelled inference/proposal.

### P2 — Iterative research with budgets and gap follow-ups
- **Action:** Wire `runIterativeResearch()` (`intelligence/research.ts:218–345`) into P0's `research.run` tool; keep the FastAPI bridge (`agentReach.ts`) as the transport. Apply authority/source classification from `config.py:309–414` to the branding search endpoint or route those queries through `/api/news/search`.
- **Acceptance:** multiple queries per brief, primary pages read, open gaps reported, contradictions surfaced, and explicit stop reasons — with the 12 s `withDeadline` behaviour preserved as a *fallback*, not the normal path.

### P3 — Replace static intake with dynamic, research-first intake
- **Action:** Remove the `QUESTION_RULES` early return (`namingDirector.ts:84–151,386–404`). Use `marketFromBrief()` and `asksKnownQuestion()` (`principal.ts:165–181`) plus the existing `acceptAssumptions` path (`namingDirector.ts:405–407`; `turn.ts:930,957`) so research runs first and a human is asked **at most one** genuinely irreversible question.
- **Acceptance:** a broad brief such as "I want to open a fisheries brand in Pakistan" triggers research and synthesis in the same turn; no fixed 3–4 question block appears unless evidence leaves a real decision open.

### P4 — Capability router with real provider semantics
- **Action:** Decide whether to configure a stronger Gemini model for `principal`/`research`/`critic` in `modelRouter.ts:30–37`, or add genuine provider adapters. Do **not** put a non-Gemini id into the current `model:` override — it would be sent to `GoogleGenAI` and fail (`gemini.ts:183–187`). If the `BF_*` router (`intelligence/catalog.ts:202–210`) is chosen, wire it into the live path; today it has no callers.
- **Acceptance:** status/report surfaces show the actual provider+model per role (`status/route.ts:22–38` currently shows only one text model), and a configured override can be observed end-to-end in traces.

### P5 — Naming memory and removal of fixed archetype menus
- **Action:** Keep the persistent cross-project memory (`nameMemory.ts:97–103,183–229`) and rejected-name rank-0 semantics (`nameMemory.ts:38`), but connect it to P1 evidence fields and retire the forced 10×5 prompt in `nameSuggestions.ts:65–102` in favour of the director's territory-driven generation (`namingDirector.ts:420–522`).
- **Acceptance:** no route forces an exact count or five named archetypes; all candidates pass memory and evidence screening.

### P6 — Execution traces exposed end to end
- **Action:** Extend `HarnessEvent` (`harnessTypes.ts:106–120`) with the `TraceEntry` fields already defined in `intelligence/types.ts:100–112` (provider, model, durationMs, researchCalls, validation, failure) and forward them through `turn/route.ts:169–171` into `useChatStudio.ts:378–391` and `Composer.tsx:94–115`.
- **Acceptance:** UI can show which model and tool produced each step, including failed tool calls, without exposing keys.

### What should be preserved
The honesty rules are worth keeping: key-free errors (`gemini.ts:64–102`; `orchestrator.ts:133–146`), unverified names never presented as clear (`nameChecker/orchestrator.ts:9–11`), rejected names retained without claiming unavailability (`nameMemory.ts:38`), staged human approval (`turn.ts:692–850`), atomic caches (`research/cache.ts:36–46`), and the live FastAPI service (`main.py:82–94`).

---

## Evidence index (files inspected for this audit)

- `src/server/brandingStudio/harness/agents/namingDirector.ts`, `marketResearchAgent.ts`, `intentRouterAgent.ts`, `creativeDirectorCritic.ts`, `promptMasterEngineer.ts`
- `src/server/brandingStudio/studioChat/turn.ts`
- `src/server/brandingStudio/harness/orchestrator.ts`
- `src/server/brandingStudio/{gemini.ts,geminiClient.ts,modelRouter.ts,nameSuggestions.ts}`
- `src/lib/brandingStudio/{types.ts,harnessTypes.ts}`
- `src/app/api/branding/names/suggest/route.ts`, `src/app/api/branding/status/route.ts`
- `src/server/research/{agentReach.ts,config.ts,cache.ts,concurrency.ts}`
- `src/server/naming/nameMemory.ts`
- `src/server/nameChecker/{orchestrator.ts,geminiSearch.ts,ddg.ts}`
- `src/server/intelligence/{principal.ts,research.ts,types.ts,llm.ts,catalog.ts}`
- `services/research-engine/{main.py,config.py,search.py,web_research.py,scrape.py,models.py}`
- `src/components/chat/{Composer.tsx,useChatStudio.ts,ChatThread.tsx}`
- `.env` (variable names only; non-secret model/provider values)
- Live probes: `GET /health`, `POST /api/research/search` at `http://127.0.0.1:8001`
