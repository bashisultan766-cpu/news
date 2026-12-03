# Principal AI Architecture

## 1. One source of truth

`src/server/intelligence/principal.ts` (`runPrincipalBrain`) owns a complete user request. There is no second orchestrator for discovery: the legacy harness (`harness/orchestrator.ts`) remains the **production engine** for approved logo/collateral work, and is invoked only after the human approval gates. The Principal Brain decides what to know before any production begins.

```
User brief
  → studioChat/turn.ts (broad-business branch)
  → runBrandDiscovery()                         [discovery.ts]
  → runPrincipalBrain()                         [principal.ts]
      UNDERSTAND → PLAN → EXECUTE real tools → INSPECT tool results
                → gap check → further research → SYNTHESIZE
                → independent/second-pass CRITIQUE → bounded revision → DECIDE
  → formatDiscoveryReport() + namingResearch + recommendation
  → runNamingDirector() (research-aware, no questionnaire)
  → persisted chat + SSE trace frames + privacy-safe execution trace
```

## 2. Adaptive loop (implemented)

| Phase | Code | Behaviour |
|---|---|---|
| UNDERSTAND | `principal.ts` `principal-understand` structured call | Extracts known facts, missing facts, assumptions and a plan. Known facts include the market parsed from the brief (`marketFromBrief`). |
| PLAN | `PrincipalDecision.plan` | Model-authored, not a fixed sequence. Tools are chosen per request. |
| EXECUTE | `principal.ts` tool switch | `research.run`, `research.search`, `research.read`, `memory.names` are real functions with timeouts and cancellation. |
| INSPECT | `principal-inspect` call | Tool results are returned into the next model message (`TOOL RESULTS FROM THIS TURN`). |
| RESEARCH FURTHER | `research.ts` gap loop | Up to `maxIterations` bounded passes; stops early if evidence covers all 16 dimensions. |
| SYNTHESIZE | `principal-synthesize` | Evidence digest + tool results; scores business models 0–10 with written justification; refuses invented market sizes. |
| CRITIQUE | `critic.ts` | Independent role where configured; honestly labelled "same-model second pass" when it is not. |
| REVISE | `principal-synthesize-revision` | At most one bounded revision pass from critic findings. |
| DECIDE | known-fact guard | A question already answered by the user is suppressed deterministically. |
| RESPOND | `discovery.ts` | 17-section opportunity report plus one optional critical question. |

Loop limits: `maxSteps` 5, `maxToolExecutions` 2, research budget 3 iterations / 14 queries / 10 reads / 40 evidence records / 180 s total. Cancellation is propagated by `AbortSignal`.

## 3. Tool calling is execution, not prose

The model returns structured tool calls (`{tool,args,reason}`) validated by `parseDecision`. The runtime executes them and returns `ToolResult` objects (ok, summary, data, duration, error). Evidence from `research.search` and `research.read` is added to the same evidence dossier used by `research.run`, so a model choosing a narrow search still produces provenance. Failed tools are recorded as failures; nothing is fabricated.

## 4. Dynamic intake — no questionnaire

- `marketFromBrief()` extracts explicit countries from natural language.
- `namingDirector.ts` no longer has a `needsIntake` early return. Its `QUESTION_RULES` are converted into **documented assumptions** (`assumptionsFromQuestions`) instead of blocking questions.
- `turn.ts` passes `acceptAssumptions: true` when discovery ran, and forwards the Principal's research and recommendation to the Naming Director.
- A single `criticalQuestion` may be appended after naming, only when the model identifies an irreversible decision that research cannot resolve. Tests assert the known-fact guard removes already-answered questions.

Expected response to "I want to open a brand of fish in Pakistan" is an autonomous research report — never "Which country?", "Which market?" or "Which product?".

## 5. Memory and context

`brandMemory.ts` reads durable chats and name memory to supply previous project names, protected/rejected names and repeated palette/archetype patterns. It is context only: no old palette or archetype is copied, and rejected names are labelled as history, not legal unavailability.

## 6. Execution traces

`trace.ts` persists a bounded (120) JSON file of decision summaries, provider/model ids, tool names, durations, research-call counts and validation outcomes. Chain-of-thought, keys and raw provider bodies are not stored; a live unit test verifies key redaction.

## 7. What the Principal does **not** do

It does not bypass approval gates, render images, spend provider image quota, or declare trademark availability. It does not claim frontier reasoning: if the configured model fails, the output is explicitly labelled an evidence-only summary.
