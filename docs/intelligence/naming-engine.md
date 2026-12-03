# Naming Engine

## 1. What was replaced

| Legacy behaviour | Current behaviour |
|---|---|
| Hard-coded `NAME_ARCHETYPES` (Modern Tech, Cultural/Regional, Abstract Global, Compound/Invented, Minimalist Luxury) forced into every suggestion | Naming Director and lightweight suggestion path choose their own territories from evidence; no forced archetype set |
| Exactly 10 names required by `suggestNames` | As many genuinely strong candidates as the brief supports (up to 15); fewer is allowed, zero is an honest error |
| `QUESTION_RULES` + `needsIntake` early return produced 3–4 fixed questions for broad ideas | Questions become documented assumptions; research runs first; at most one critical question from the Principal |
| One fixed generation prompt | Separate territory, candidate, critic and ranking passes with research and recommendation injected |
| Static fallback lists | No static candidate arrays; a failed model call is reported as failure |

`src/lib/brandingStudio/types.ts` still exports `NAME_ARCHETYPES` for legacy display compatibility, but no naming prompt requires or enumerates it.

## 2. Naming Director pipeline

1. **Understand** — industry/niche/market from brief plus Principal recommendation and user answers.
2. **Research** — Principal research dossier (`deps.research`) is reused; a fallback two-query search remains for callers without discovery.
3. **Territories** — 3–6 model-authored territories with evidence basis and claims requiring substantiation.
4. **Candidates** — independently generated across territories; mix of real words, compounds, metaphor, heritage, geography only when substantiated, invented and abstract names. Every candidate carries pronunciation, construction, meaning, rationale, market fit, linguistic risks and evidence status.
5. **Deterministic audit** — `diversityAudit`: exact, phonetic, stem, edit-distance and suffix-cluster checks within the round.
6. **Cross-project memory** — `filterNovelNames` against `nameMemory.ts` (Koraq, Zovira, Shift Metric, Raw Painter seeded from confirmed earlier projects, plus all generated/approved/rejected names). Rejected names remain in history with status `rejected`; that is **not** a claim of legal unavailability.
7. **Independent/second-pass critic** — weighted 0–10 scoring via the `critic` role; issues are appended to linguistic concerns.
8. **Ranking** — documented weights (business fit 20, distinctiveness 20, memorability 15, pronunciation 10, market fit 10, linguistic safety 10, originality 10, extensibility 5).
9. **Persistence** — all candidates, including rejected, are written to `data/naming/name-memory.json` so a later project cannot silently reuse them.

## 3. Claim honesty

`unsubstantiatedClaims()` rejects positioning that asserts glacial/volcanic/alpine/mineral/electrolyte/alkaline/certified/clinical properties not present in verified facts. No trademark or domain claim is called legally cleared: the UI shows `CLEAR`, `UNVERIFIED` or `CONFLICT` from a live checker and explicitly warns that registry verification is required.

## 4. Test evidence

- `namingEngine.test.ts`: broad brief now proceeds on documented assumptions; six industries return six different candidate collections; Koraq from an old streetwear project is rejected.
- `nameSuggestions.test.ts`: prompt no longer forces five archetypes or ten names; fewer strong names are kept; zero names is an honest error.
- `acceptance.test.ts` (MOCK): five required briefs produce five different research plans, recommendations and candidate collections, with no questionnaire.
