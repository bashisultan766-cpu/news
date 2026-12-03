# Current AI Brain — Forensic Audit (Phase 0)

> **Post-audit implementation note.** This document records the legacy brain as inspected during Phase 0. While it was being written, the Principal Brain (`src/server/intelligence/*`) was implemented and wired into the naming/discovery branch of `studioChat/turn.ts` through `runBrandDiscovery()`. Statements below that a module "has no callers" or "is unwired" describe the audit snapshot and are superseded by `implementation-report.md` and `principal-ai-architecture.md`.

**Subject:** Brand Forge chat-first Branding Studio (`E:\Branding generator\branding tool`)
**Date of audit:** 2026-11-29
**Scope:** What actually processes a user request today, end to end. No source code, `.env`, `data/`, or any other file was modified during this audit. No npm/build command was run.

## Evidence convention

- **Confirmed** = directly observed in the cited file/line or in a live request made during this audit.
- **Not observed** = searched for and absent from the inspected wiring; not a claim about impossibility in general.
- **Hypothesis** = an interpretation that has not been measured. Hypotheses are labelled explicitly.
- `.env` was inspected **by variable name only** for credentials. Non-secret configuration values (model ids, `IMAGE_PROVIDER`) are quoted verbatim; key/token values are never printed.

---

## 1. Executive summary

1. There is **no wired autonomous "principal brain"** in the live chat pipeline. Every user turn is classified by one Gemini intent-router call and then dispatched by hard-coded action handlers in `studioChat/turn.ts` (confirmed: `turn.ts:856–883`; `harness/orchestrator.ts:577–632`). A principal orchestrator with a real tool loop exists at `src/server/intelligence/principal.ts:187–321`, but no file in `src/` imports it (confirmed by repository-wide search: only self-references inside `src/server/intelligence/`).
2. **All text agents use one model**: `gemini-3.5-flash-lite`. `gemini.ts:21,42–44`; `.env:33` (`GEMINI_TEXT_MODEL=gemini-3.5-flash-lite`). `modelForRole()` supports role overrides, but only naming's creative and critic roles call it, and neither override is set in `.env` (`modelRouter.ts:30–37,48–61`; `namingDirector.ts:14,415–416`).
3. **Research is genuinely live but shallow**: a FastAPI service supplies web search/page reads, yet market research makes **one ungrounded synthesis call** and competitor exploration runs **one query plus the top three URLs** (`marketResearchAgent.ts:261–300,311–341`; `agentReach.ts:234–293`).
4. **Naming has two separate paths**: a 4-round director with dynamic prompts (`namingDirector.ts:371–626`), and a second, fixed-prompt API path that forces exactly 10 names across five hard-coded archetypes (`nameSuggestions.ts:65–102`; `types.ts:286–292`; `names/suggest/route.ts:40`).
5. **The questionnaire behaviour is hard-coded**, not model-planned: six regex-matched industry question sets plus defaults (`namingDirector.ts:84–151`) and an early `needsIntake` return that defers all research (`namingDirector.ts:386–404`; `turn.ts:926–978`).
6. **Tool activity is visible in the UI**, but only as stage/trace labels and statuses — no model id, token usage, or tool arguments are sent to the client (`harnessTypes.ts:106–120`; `turn/route.ts:169–171`; `useChatStudio.ts:366–391`; `Composer.tsx:94–115`).

---

## 2. Full request path (observed)

### Step 0 — Client and transport
The composer submits a turn to `POST /api/branding/chats/[id]/turn` (`useChatStudio.ts:347`). The route parses the body (`turn/route.ts:120–129`), creates an SSE stream with a per-turn `generation` id (`turn/route.ts:131–164`), and calls `runChatTurn(...)` (`turn/route.ts:166–168`). `HarnessEvent` frames are mapped to SSE events (`turn/route.ts:169–209`).

### Step 1 — Stage approval gate (before any LLM intent call)
`runChatTurn` first runs `handleStages()`, which handles final-name confirmation, logo-generation approval, master-logo lock and full-branding approval (`turn.ts:692–850`). The comment at `turn.ts:693–694` states these run before intent routing so consent cannot be reinterpreted. This stage uses deterministic workflow transitions (`turn.ts:720–727,775–837`) and calls `harnessOrchestrator.establishBrand()` on final-name confirmation (`turn.ts:704–719`).

### Step 2 — Intent router (first LLM call of an ordinary turn)
`routeIntent()` calls `client.json()` with a fixed router schema (`intentRouterAgent.ts:19–33,42–76`), temperature `0.1` (`intentRouterAgent.ts:74`). Context: the message, last 8 history messages, active-brand summary, pending name candidates, and chat training rules (`intentRouterAgent.ts:64–73`). It returns one of 21 `ChatAction` values plus brand ids, ratios, products, market and a `needsLiveResearch` boolean (`intentRouterAgent.ts:12–17,30–33,93–108`). No model override is passed.

### Step 3 — Chat turn dispatch
`turn.ts:867–879` merges the router output with the client input. Conversational actions go to `brandConsultant()` or `creativeDirectorChat()` (`turn.ts:883–908`); naming actions go to `runNamingDirector()` (`turn.ts:926–960`); production actions go to the harness orchestrator (e.g. `turn.ts:704–719`, `778`, `823`).

### Step 4 — Naming / orchestrator
- **Naming:** `runNamingDirector()` performs research, then up to three structured LLM rounds (territories, candidates, critic) and a deterministic audit + memory filter (`namingDirector.ts:371–626`).
- **Brand production:** `identitySystem()` runs three fixed stages in sequence — market research → brand strategist → identity architect (`orchestrator.ts:577–612`) — followed by the Brand DNA Guard (`orchestrator.ts:613–630`). `establishBrand()` wraps that into stage 2 (`orchestrator.ts:1222–1256`); `generateLogoSet()` is stage 3 and `produceBrandAssets()` is stage 6 (`orchestrator.ts:1258–1289`).

### Step 5 — GeminiClient → model provider
Every harness agent uses `GeminiClient.json()` (`geminiClient.ts:56–102`). It forwards `model` only if the caller supplied one (`geminiClient.ts:68`), passes `webSearch` only if requested (`geminiClient.ts:67`), validates with a per-call `parse` function, and performs **one guided repair** with the rejected JSON and exact diagnostic (`geminiClient.ts:84–93`). `generateJson()` defaults to `textModel()` (`gemini.ts:427`), sets `responseMimeType: "application/json"`, temperature default `0.4`, max tokens `4096`, a 90 s abort signal, and optional Google Search tools (`gemini.ts:436–444`). `invoke()` constructs `new GoogleGenAI({ apiKey: selection.key })` and calls `ai.models.generateContent(...)` (`gemini.ts:166–187`). There is no other SDK/provider dispatch in this path.

### Step 6 — Research tools
Web access is **not** a model tool call in the harness. It is a TypeScript HTTP bridge to a persistent FastAPI engine on `127.0.0.1:8001` (`agentReach.ts:1–8`; `config.ts:6–8`). `webSearch` POSTs `/api/research/search`; `webRead` POSTs `/api/research/read` (`agentReach.ts:90–104,121–176`). The Python engine uses `ddgs` for search and `crawl4ai`/httpx for reads (`services/research-engine/web_research.py:20–28,66–96,122–212`; `scrape.py:3–8,38–44`). A separate Gemini Google Search grounding path exists only in the name checker (`nameChecker/geminiSearch.ts:272,282`).

### Step 7 — Validation
`GeminiClient.json()` rejects payloads whose `parse` returns `null` and retries once with a diagnostic (`geminiClient.ts:75–99`). Additional deterministic validators: research schema/merge (`marketResearchAgent.ts:243–259,137–241`), naming diversity/claim screening (`namingDirector.ts:322–367`, with `UNSUBSTANTIATED_CLAIMS` at `239–250`), name memory (`nameMemory.ts:183–229`), and name verification (RDAP/DNS/web/registries/presence, `nameChecker/orchestrator.ts:287–752`).

### Step 8 — UI
Trace and stage events from the harness are collected server-side (`turn.ts:539–559`), pushed over SSE (`turn/route.ts:169–171`), reduced to at most four live steps in the client (`useChatStudio.ts:378–391`), and rendered by `Composer.tsx:94–115` and `ChatThread.tsx:307–308`.

---

## 3. Answers to the brief's 20 questions

**1. Which model processes the main user request?**
`gemini-3.5-flash-lite`. The intent router, chat agents and production agents all call `client.json()` without a `model` override, so `generateJson()` uses `textModel()` (`gemini.ts:427`), which reads `GEMINI_TEXT_MODEL`/`GEMINI_MODEL` and defaults to `gemini-3.5-flash-lite` (`gemini.ts:21,42–44`); `.env:33` sets that exact value. No `BRAND_REASONING_MODEL` override exists in `.env` (name scan of `.env`). Confirmed.

**2. Which model does industry research?**
`gemini-3.5-flash-lite` for the single synthesis call (`marketResearchAgent.ts:290–297`, no `model:` field); live competitor data comes from the FastAPI bridge, not from the model. Confirmed.

**3. Which model does naming?**
Naming director creative and critic calls use `modelForRole("naming-creative")` and `modelForRole("critic")` (`namingDirector.ts:415–416,425,472,554`) — both resolve to `textModel()` because `NAMING_MODEL` and `NAMING_CRITIC_MODEL` are not set in `.env` (`modelRouter.ts:30–37,48–51`). The second naming path (`nameSuggestions.ts:89–92`) calls `generateJson()` with no override. All are `gemini-3.5-flash-lite`. Confirmed.

**4. Which model does strategy?**
`gemini-3.5-flash-lite`: `brandStrategist` (`brandStrategist.ts:410–414`) and `identityArchitect` (`identityArchitect.ts:284–289`) call `client.json()` with no `model`. Confirmed.

**5. Which model writes image prompts?**
`gemini-3.5-flash-lite`: `promptMasterEngineer` (`promptMasterEngineer.ts:241–253`), `collateralArtDirector` (`collateralArtDirector.ts:242,264`) and `promptRefiner` (`promptRefiner.ts:108`) use `client.json()` with no override. `imagePromptEngineer.ts` makes **no LLM call** — it builds typed briefs deterministically from persisted data (`imagePromptEngineer.ts:1–6,32–60`). Actual raster images use the separate image model `gemini-2.5-flash-image` (`gemini.ts:22,56–58`; `.env:5`). Confirmed.

**6. Which model is the critic?**
Two critics, both `gemini-3.5-flash-lite`: the naming critic (`namingDirector.ts:552–557`, override unset) and the Creative Director prompt critic (`creativeDirectorCritic.ts:278–304`, no override; approval threshold at `creativeDirectorCritic.ts:311–317`). Confirmed.

**7. What is the fallback?**
At the key level, Gemini rotation walks all 15 keys on quota and up to 6 on transient outage (`gemini.ts:26–29,240–298`). At the model level, `fallbackTextModel()` returns `undefined` when the configured fallback equals the primary (`gemini.ts:50–54`); `.env:33–34` sets both to `gemini-3.5-flash-lite`, so **no second text model is active**. Images fail over to Cloudflare only after Gemini is exhausted (`providerRegistry.ts:60–79`; `AGENTS.md` pipeline rules). Confirmed.

**8. Do all agents share `textModel()`?**
Yes for every harness agent except the two naming roles, which *ask* for a role override that currently resolves to the same `textModel()` (`namingDirector.ts:14,415–416`; `modelRouter.ts:48–60`). `modelForRole` appears nowhere else in `src/` (repository search). Confirmed.

**9. Is there real model-level routing?**
No dispatch exists. `modelForRole()` returns a `ModelAssignment` string only (`modelRouter.ts:48–61`); `geminiClient.json()` forwards it as `model:` (`geminiClient.ts:68`); `generateJson()` puts it in `GenerateArgs.model` (`gemini.ts:427,432–434`); the only SDK constructed is `GoogleGenAI` (`gemini.ts:183`). A non-Gemini provider id would therefore be sent to the Gemini SDK as a Gemini model name, not routed to another provider. The `BF_*` capability router in `src/server/intelligence/catalog.ts:202–210` is not imported by anything in `src/`. Confirmed (structural); actual rejection of a foreign id was not executed in this audit.

**10. Are there genuine web-search/source-reading tools?**
Yes. `webSearch`/`webRead` are real HTTP calls to a live FastAPI engine (`agentReach.ts:90–104,121–176`; `services/research-engine/main.py:148–181`). Search uses `ddgs` text + news results (`web_research.py:66–96,142–179`); reads use `crawl4ai` with an httpx/BeautifulSoup fallback (`scrape.py:3–8,38–44`). Note: the authority-domain/two-source verification rules in `config.py:309–414` and `search.py:672–766` apply to `/api/news/search`, **not** to the `/api/research/search` endpoint the branding harness calls. Also, live quality is not guaranteed — see Q17 and the observed live probe in the research-capability audit. Confirmed.

**11. Does the principal independently plan and execute tool calls?**
Not in the wired product. The turn is classified by an LLM router and then handled by fixed action branches (`turn.ts:856–883`), and brand production is a fixed three-stage sequence (`orchestrator.ts:577–632`). A real tool-loop implementation exists at `principal.ts:187–321` (decide → execute registered tools → inspect results → synthesize) but has no callers in `src/` (repository search). Confirmed.

**12. Is there a fixed question flow?**
Yes, for broad business statements. `QUESTION_RULES` contains six regex-matched industries with 3–4 questions each, plus three default questions; `intakeQuestionsFor()` caps to four (`namingDirector.ts:84–151`). `runNamingDirector()` returns `needsIntake: true` with `research` explicitly marked "Research deferred until intake answers are supplied" (`namingDirector.ts:386–404`), and `turn.ts:962–977` renders the numbered questions. Confirmed.

**13. Are naming archetypes hard-coded?**
Yes **in the second naming path only**. `NAME_ARCHETYPES` is a five-item constant (`types.ts:286–292`); `buildSuggestPrompt()` demands exactly 10 names, two per archetype (`nameSuggestions.ts:65–82`), and `parseSuggestions()` enforces the 10/5 constraint (`nameSuggestions.ts:44–63,93–102`). This route is `POST /api/branding/names/suggest` (`names/suggest/route.ts:40`). The director path instead asks the model for territories (`namingDirector.ts:420–459`) and does not force archetypes. Confirmed.

**14. Is there one fixed naming prompt?**
Two different answers by path:
- Director: **no single fixed prompt** — four separately authored structured calls with brief/facts/history/research injected (`namingDirector.ts:423–458,470–522,552–577`).
- Suggest API: **yes** — one template with a fixed ten-name/five-archetype instruction (`nameSuggestions.ts:65–82`) plus a fixed alternatives template (`nameSuggestions.ts:119–125`). Confirmed.

**15. Are cached/previous candidate arrays reused as new candidates?**
No candidate arrays are replayed as fresh output. `nameSuggestions.ts:89–92` makes a fresh call per request; `withTenAlternatives()` keeps existing suggestions from a check report and pads them via a new Gemini call (`nameSuggestions.ts:133–173`). The director calls `knownNames()` and `filterNovelNames()` to **exclude** prior names (`namingDirector.ts:417–418,540–547`; `nameMemory.ts:263–284`) and persists accepted + rejected names (`namingDirector.ts:599–612`). What *is* cached: web search (10 min), web reads (30 min) (`agentReach.ts:15–16`; `cache.ts:48–59`), and name-check reports (`nameChecker/orchestrator.ts:325–336,742–747`). Confirmed.

**16. Is research iterative?**
Not in the wired branding pipeline. Market research makes one ungrounded synthesis call (`marketResearchAgent.ts:261–300`), and competitor exploration issues one query and reads at most three URLs (`agentReach.ts:234–293`). An iterative, budgeted research engine with gap-driven follow-ups exists at `intelligence/research.ts:218–345` but is unwired. Confirmed.

**17. Timeouts (observed values).**
- Text/JSON Gemini calls: **90,000 ms** (`gemini.ts:24,440`).
- Market research deadline: **12,000 ms** via `withDeadline` (`marketResearchAgent.ts:30–42,321–341`).
- Naming searches: `timeoutMs: 12_000` per query (`namingDirector.ts:210–211`).
- `agentReach` web search: default **12,000 ms** (`agentReach.ts:17,99,122–126`); web read: minimum **45,000 ms** (`agentReach.ts:153–165`).
- Name-check grounding: **20,000 ms** (`geminiSearch.ts:16`); keyless DDG: **8,000 ms** (`ddg.ts:12`).
- Image generation default: `IMAGE_TIMEOUT_MS ?? 35_000` (`providerRegistry.ts:39–50`).
- Live search quality caveat: a live probe during this audit for `Pakistan Marine Fisheries Department fisheries statistics` returned **one irrelevant BMJ nuclear-war editorial**; this is observed evidence that a single query is unreliable (recorded in `research-capability-audit.md`). Confirmed.

**18. Is agent context sufficient?**
Mixed, and this is where the strongest *structural* weakness lies:
- Intent router receives message + 8 messages + brand summary + pending names + instructions (`intentRouterAgent.ts:64–73`).
- Market research's model receives a digest clamped to **2,500 characters** and 6 competitors, not raw evidence records (`marketResearchAgent.ts:27–28,157–180,281–288`).
- The naming critic receives only the business text (2,000 chars), industry and candidate one-liners (`namingDirector.ts:558–563`); it does **not** receive `research.sources`, `territories`, or name-memory conflicts.
- The image-prompt agent receives DNA, dossier, concepts and skills (`promptMasterEngineer.ts:257–268`).
Whether this *causes* lower output quality is a **hypothesis**; no benchmark was run in this audit.

**19. What is the critic's evidence basis?**
- Naming critic: no live evidence attachments — only the brief, detected industry and the candidate list with one-line positioning (`namingDirector.ts:552–563`). Its system prompt asks it to penalise generic constructions and similarities to a protected list, but no protected-name list is actually injected into that prompt (compare `namingDirector.ts:491` in the generation call). Confirmed.
- Creative Director prompt critic: receives the generated prompts, Brand DNA, specs and loaded skills, plus deterministic local issue checks (`creativeDirectorCritic.ts:272–299`). Approval requires ≥ 8.5/10 with zero deterministic issues (`creativeDirectorCritic.ts:311–317`). Confirmed.

**20. Does the UI show agent actions?**
Yes, partially. `HarnessEvent` defines `stage`, `trace` (stage/label/status/detail), `progress`, `workflow` and asset events (`harnessTypes.ts:106–120`). `stage()` emits running/done/failed traces around each harness agent (`orchestrator.ts:114–116,148–159`). The route forwards them as SSE (`turn/route.ts:169–171`), the client keeps the last four (`useChatStudio.ts:378–391`) and `Composer.tsx:99–116` renders them with status marks. **Not shown:** model id, tool arguments, evidence urls, or token/cost data — none of those fields exist on the wire event (`harnessTypes.ts:106–120`). Confirmed.

---

## 4. Per-agent table

"Model actually used" means the resolved value in the current `.env`; "reasoning config" means the explicit `temperature` at the call site or the `gemini.ts:438` default. All agents instantiate `GeminiClient` unless a test injects one.

| Agent file | LLM call made | Model actually used | Tools available to the agent | Context injected | Reasoning config |
|---|---|---|---|---|---|
| `harness/agents/intentRouterAgent.ts` | `client.json` at `:53` → `generateJson` | `gemini-3.5-flash-lite` (no override) | None (JSON schema only) | Message, last 8 messages, brand summary, pending names, training rules (`:64–73`) | `temperature: 0.1` (`:74`) |
| `harness/agents/brandConsultantAgent.ts` | `client.visionJson` `:44`; `client.json` `:77,126,193` | `gemini-3.5-flash-lite` | Structured vision for user-supplied reference image (via `geminiClient.ts:104–137`) | See call sites `:40–77,122–126,189–193` (brand summary/history/instructions passed by `turn.ts:883–904`) | Default `0.4` (vision defaults `0.35`, `gemini.ts:545`) |
| `harness/agents/marketResearchAgent.ts` | `client.json` at `:290` — **one ungrounded call for all three angles** | `gemini-3.5-flash-lite` | No model tool; live evidence fetched by `exploreNicheCompetitors` HTTP bridge at `:318–329` | Skills + profile context + 2,500-char evidence digest; explicitly told "Do not call any live search tool" (`:273–288`) | `temperature: 0.3` (`:294`) |
| `harness/agents/namingDirector.ts` | `client.json` ×3: territories `:423`, candidates `:470`, critic `:552` | `gemini-3.5-flash-lite` for all; creative/critic role strings from `modelForRole` at `:415–416` resolve to base | `webSearch` called directly via `researchNaming` (`:203–211`); deterministic memory filter (`:540–547`); no SDK tool flag | Brief/facts/assumptions/history/research URLs/protected names (`:434–441,484–495`), critic gets brief+industry+candidates only (`:558–563`) | `0.5` territories, `0.9` candidates, `0.25` critic (`:433,483,557`) |
| `harness/agents/brandStrategist.ts` | `client.json` at `:414` | `gemini-3.5-flash-lite` | None | `profile`, `instructions`, `report`, market-research dossier passed at `orchestrator.ts:586–595` | Default `0.4` |
| `harness/agents/identityArchitect.ts` | `client.json` at `:289` | `gemini-3.5-flash-lite` | None | profile, dossier, strategy, strategyBible, style, instructions, differentiation, industry intel (`orchestrator.ts:598–611`) | Default `0.4` |
| `harness/agents/logoCraftDirector.ts` | `client.json` at `:147` and `:300` | `gemini-3.5-flash-lite` | None | See call sites `:143–147,295–300` | Default `0.4` |
| `harness/agents/promptMasterEngineer.ts` | `client.json` at `:253` and `:331` | `gemini-3.5-flash-lite` | None | DNA, dossier, concepts, brand name, instructions, skills, critic feedback, revision note (`:257–268`, `:244–252`) | `0.7` (`:269`) |
| `harness/agents/imagePromptEngineer.ts` | **No LLM call** — deterministic brief builder (`:1–6,32–60`) | Not applicable | None | DNA/products/market/application/aspect ratio from persisted data | Not applicable |
| `harness/agents/creativeDirectorCritic.ts` | `client.json` at `:286` | `gemini-3.5-flash-lite` | None | Prompt set, DNA, specs, rubric, lessons, skills, revision note (`:281–299`); deterministic issue checks (`:272–276`) | `0.2` (`:299`) |
| `harness/agents/promptRefiner.ts` | `client.json` at `:108` | `gemini-3.5-flash-lite` | None | See call site `:101–108` | Default `0.4` |
| `harness/agents/collateralArtDirector.ts` | `client.json` ×2 at `:242,264` | `gemini-3.5-flash-lite` | None | See call site `:204–264` | Default `0.4` |
| `harness/agents/socialCampaignDirector.ts` | `client.json` at `:172` | `gemini-3.5-flash-lite` | None | See call site `:165–172` | Default `0.4` |
| `harness/agents/crossSetAuditor.ts` | `client.json` at `:71` | `gemini-3.5-flash-lite` | None | See call site `:62–71` | Default `0.4` |
| `server/brandingStudio/nameSuggestions.ts` (second naming path) | `generateJson` at `:89–92` and `:149` | `gemini-3.5-flash-lite` | None | Fixed prompt + industry block (`:65–82`) | Default `0.4` |
| `server/naming/...` → `nameChecker/geminiSearch.ts` (name verification) | Direct `GoogleGenAI` call with `tools:[{googleSearch:{}}]` at `:272,282` | `textModel()` = `gemini-3.5-flash-lite` (`:14`) | Google Search grounding | Name/slug query; only `groundingChunks` become sources (`:1–7`) | Not specified locally |
| `server/intelligence/principal.ts` (**unwired**) | `callStructured` at `:229,325` | Dependent on `BF_*` catalog; no `BF_*` names in `.env` | `research.run`, `research.search`, `research.read`, `memory.names` executed by the runtime (`:268–311`) | Evidence digest, prior tool results, known/missing facts (`:240–249,336–344`) | `0.2` decision, `0.35` synthesis (`:250,345`) |

---

## Evidence index (files inspected for this audit)

- `.env` (variable names only; non-secret config values quoted)
- `AGENTS.md`
- `src/app/api/branding/chats/[id]/turn/route.ts`
- `src/app/api/branding/names/suggest/route.ts`
- `src/app/api/branding/status/route.ts`
- `src/lib/brandingStudio/harnessTypes.ts`
- `src/lib/brandingStudio/types.ts`
- `src/server/brandingStudio/gemini.ts`
- `src/server/brandingStudio/geminiClient.ts`
- `src/server/brandingStudio/modelRouter.ts`
- `src/server/brandingStudio/providerRegistry.ts`
- `src/server/brandingStudio/nameSuggestions.ts`
- `src/server/brandingStudio/imageProvider.ts`
- `src/server/brandingStudio/harness/orchestrator.ts`
- `src/server/brandingStudio/studioChat/turn.ts`
- `src/server/brandingStudio/harness/agents/*.ts` (all 16 agent files)
- `src/server/intelligence/{principal,research,types,llm,catalog}.ts`
- `src/server/naming/nameMemory.ts`
- `src/server/nameChecker/{index,orchestrator,geminiSearch,ddg}.ts`
- `src/server/research/{agentReach,cache,concurrency,config}.ts`
- `services/research-engine/{main,config,search,web_research,scrape,models}.py`
- `src/components/chat/{Composer,ChatThread,ChatStudio,useChatStudio}.tsx/.ts`
- Live HTTP probes: `GET http://127.0.0.1:8001/health`, `POST http://127.0.0.1:8001/api/research/search`
