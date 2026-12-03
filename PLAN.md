# Upgrade plan — Brand Forge → AI Branding Studio

Audited baseline: Next.js 16 App Router, React 19, TS strict, Tailwind v4,
Vitest. 3.4k LOC, 34 tests green. Core generator is deterministic and pure, but
it is *name-driven*: the description, audience, positioning, and industry visual
language never reach the logo engine, and all six marks share one 200×200 square
viewBox. That is the root cause of "every logo looks the same".

## Preserved

- `src/lib/{rand,color,typography,logo,brand,exporters,download}.ts` behaviour
  and their tests (backward compatible).
- Determinism rule: no `Math.random()` in `src/lib`.
- Dark studio chrome, `.card/.field/.btn/.chip/.tile` primitives.
- Self-contained SVG exports.

## Added layers

| Layer | Module | Purpose |
| --- | --- | --- |
| Intake | `lib/studio/brief.ts` | Free-text brief → structured, scored analysis |
| Industry | `lib/studio/industry.ts` | 16 visual languages + keyword inference + custom |
| Naming | `lib/studio/naming.ts` | Morpheme-based candidates, phonetics, scoring |
| Logo | `lib/studio/logocore.ts`, `logoconcepts.ts`, `logovariants.ts` | Blueprint → motif → composition, 6 archetypes, 7 production variants |
| Strategy | `lib/studio/strategy.ts` | Foundation, archetype, personas, messaging |
| Visual | `lib/studio/visual.ts` | Patterns, iconography, photography, grids |
| Packaging | `lib/studio/packaging.ts` | 12 parametric mockups, per-industry sets |
| Applications | `lib/studio/applications.ts` | Cards, letterhead, social, web, merch |
| Book | `lib/studio/brandbook.ts` | Multi-page guidelines + print HTML |
| Research | `server/research.ts` + `server/providers/*` | RDAP, web search, TM links |
| AI | `server/providers/{llm,image}.ts` | OpenAI/Anthropic/Gemini/Ollama, images |
| API | `app/api/*` | health, research, names, ai enrichment, image |
| Store | `lib/studio/store.ts` | Project persistence, versions, undo |

## Logo engine contract

`renderLogo(blueprint, palette, pairing, brandName, variant)` where variant ∈
`primary | symbol | wordmark | stacked | mono | inverse | compact`.

- Composition aspect is part of the blueprint, so wordmarks are wide, emblems
  are tall, symbols are square, and combination marks are stacked. No forced
  200×200 grid.
- Motifs are parametric and drawn from the industry shape language (corner
  treatment, stroke weight, symmetry, density, dynamic angle).
- All six concepts must differ in *archetype* and in *motif family*.

## Verification

`npm run typecheck`, `npm test`, `npm run build`, then a scripted browser pass
over the full wizard with DOM assertions and console monitoring.
