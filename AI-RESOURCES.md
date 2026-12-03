# AI resources research — Brand Forge image-generation upgrade

Research date: **2026-11-18**. Research-only task: no application source, config,
or test files were changed. Facts below come from the official docs/URLs shown;
anything not confirmed there is explicitly marked **unverified**.

---

## (a) ECC harness inventory (verified)

Sources inspected: `.opencode/README.md`, `ECC-SETUP.md`, plus a direct listing
of `.opencode/agents`, `.opencode/commands`, `.opencode/skills`.

| Component | Count | Location / names |
| --- | --- | --- |
| Subagents | 8 | `.opencode/agents/`: `architect.md`, `build-error-resolver.md`, `code-reviewer.md`, `doc-updater.md`, `planner.md`, `refactor-cleaner.md`, `security-reviewer.md`, `tdd-guide.md` |
| Slash commands | 9 | `.opencode/commands/`: `build-fix.md`, `code-review.md`, `plan.md`, `refactor-clean.md`, `security.md`, `tdd.md`, `test-coverage.md`, `update-docs.md`, `verify.md` |
| Skills | 6 | `.opencode/skills/`: `api-design/`, `coding-standards/`, `frontend-patterns/`, `security-review/`, `tdd-workflow/`, `verification-loop/` |
| Instructions | 1 | `AGENTS.md` (project-specific, not ECC's own) |
| Config | 1 | `opencode.json` — declares `AGENTS.md` as instruction source only |

Scope decisions stated in the two inventory docs and consistent with the files:

- **Curated project-local slice** of ECC (`github.com/affaan-m/ECC`, MIT): 8 of 72
  agents, 9 commands, 6 of 327 skills. Nothing written globally
  (`~/.config/opencode`, `~/.claude` untouched).
- **Hooks / plugin runtime off.** No `plugins/` or `hooks/` installed; no automatic
  shell guards, formatters, notifications or post-edit scripts.
- **No `ecc-universal` runtime dependency** in the app.
- V2 adaptations: command frontmatter `subtask:` → `subagent:`; V1 agent entries
  converted to `.opencode/agents/*.md` with `mode: subagent` and `edit: deny`.
- OpenCode auto-discovers `.opencode/agents`, `.opencode/commands`,
  `.opencode/skills`.

**Git check:** `git remote -v` in `E:\Branding generator\branding tool` returned
`fatal: not a git repository (or any of the parent directories): .git` (exit 128).
There is **no git repo and no remote**; no remote URL is claimed anywhere in this
report.

Note: the new skills installed by this task live in **`.agents/skills/`**, not in
`.opencode/` — `.opencode/` was not modified.

---

## (b) public-apis findings

Source: `https://raw.githubusercontent.com/public-apis/public-apis/master/README.md`
(2,987 lines, fetched 2026-11-18). The list is a community directory: "Auth /
HTTPS / CORS" columns are the *listing's* claims, not a license or quota
guarantee. "Free" in a listing frequently means limited or non-commercial only.

### Relevant listings (directory-level facts + official-doc verification where fetched)

| API (category in list) | Relevant to | Listing facts (Auth / HTTPS / CORS) | Verified official-doc facts | Commercial / quota caveat |
| --- | --- | --- | --- | --- |
| **Replicate** (Machine Learning) | Generation, editing, upscaling via hosted models | `apiKey`, Yes, Yes | Pay-as-you-go compute billing; public models billed only for active time; select models have limited free trials then billing required | **Paid** beyond limited trials ([docs](https://replicate.com/docs/topics/billing)) |
| **Hugging Face** (Machine Learning) | Generation, LLM text, model discovery | `apiKey`, Yes, Yes | Inference Providers: one HF token, no markup over provider price; free accounts have **no** monthly credits (must buy credits or upgrade); PRO/Team $2/mo credits | **Paid PAYG** for free accounts ([docs](https://huggingface.co/docs/inference-providers/pricing)) |
| **Google Gemini** (Machine Learning) | LLM text / multimodal | `apiKey`, Yes, Unknown | Not fetched — **unverified** | Verify free tier and terms |
| **Groq / Mistral AI / OpenRouter / Together AI / Cohere / Requesty / TokenRoute** (Machine Learning) | LLM text for brand copy/taglines | `apiKey`, Yes, Yes; several listings say "with a free tier" | Not fetched — **unverified** | Free tiers are limited; verify rate limits and commercial terms per provider |
| **DeepAI** (Machine Learning) | AI image generation / image processing | `apiKey`, Yes, Yes | Not fetched — **unverified** | Listing gives no quota; verify |
| **Cloudmersive** (Machine Learning) | Image recognition / image processing | `apiKey`, Yes, Yes | Not fetched — **unverified** | Verify pricing/license |
| **Clarifai / Imagga / Roboflow Universe** (Machine Learning) | Image tagging/moderation/vision | `apiKey`/`OAuth`, Yes, Unknown/Yes | Not fetched — **unverified** | Verify pricing/license |
| **Tanvo** (Machine Learning) | Image/video/song generation (30 models, "with a free tier") | `apiKey`, Yes, Yes | Not fetched — **unverified** | Free tier limited; verify |
| **Kavel** (Photography) | Generate/edit images with AI, "no key or account required" | No, Yes, No | Not fetched — **unverified** | **Free but no-key implies limited/unsupported for production; do not rely on it commercially without verification** |
| **Améthyste** (Art & Design) | Image generation for Discord | `apiKey`, Yes, Unknown | Not fetched — **unverified** | Verify |
| **UpRes** (Art & Design) | AI upscaling to 8K (Real-ESRGAN, SeedVR2, AuraSR) | `apiKey`, Yes, Yes | Not fetched — **unverified** | Almost certainly paid; verify |
| **pic2svg** (Art & Design) | Raster → SVG vector conversion | No, Yes, No | REST `POST https://api.pic2svg.com/api/v1/trace` and MCP `https://pic2svg.com/api/mcp`; **no account**; **50 traces/client/day** and **500/day global** default; ~45 MB request cap; ~600,000 px trace resolution; SVG only; temp files deleted | **Free within daily allowance**; PDF/EPS/AI/DXF are paid ([docs](https://pic2svg.com/mcp/)) |
| **Pixel Encounter** (Art & Design) | SVG icon generator | No, Yes, No | Not fetched — **unverified** | Verify quota/license |
| **Iconify** (Art & Design) | 200+ open-source SVG icon sets, search/fetch | No, Yes, Yes | Public API `https://api.iconify.design`, 300k+ icons; servers **free** but have anti-abuse limits; self-host for unlimited; docs released **Apache 2.0** | **Free with fair-use limits**; per-icon-set licenses still apply ([docs](https://iconify.design/docs/api/)) |
| **raFont** (Art & Design) | Font/typography discovery (1,500+ free fonts, previews) | No, Yes, Yes | Discovery endpoints `/.well-known/api-catalog`, `/.well-known/openapi.json`, `/ai.txt`; `/api/search_suggest.php?q=…`, `/api/health.php` | "Free" fonts still need per-font license check ([docs](https://rafont.com/api-docs)) |
| **Colormind** (Art & Design) | Color scheme generation | No, **No (HTTP)**, Unknown | `http://colormind.io/api/`; models `default`/`ui`; daily-refreshed models | **Explicitly free for personal and non-commercial use only — commercial use requires contacting the author. Unsuitable for a commercial product as-is.** ([docs](https://colormind.io/api-access/)) |
| **The Color API** (Art & Design) | Color conversion, naming, schemes, SVG swatches | No, Yes, Yes | `/id`, `/scheme` endpoints; JSON/HTML/SVG output; scheme modes monochrome/analogic/complement/triad/quad; open source | No auth; **rate limits not published on docs page — unverified** ([docs](https://www.thecolorapi.com/)) |
| **PickShade** (Art & Design) | Color conversion, WCAG/APCA contrast, palettes/tokens | No, Yes, Yes | Not fetched — **unverified** | Verify quota/license |
| **Paint Color HQ** (Art & Design) | Map hex → real paint colors (CIEDE2000) | No, Yes, Yes | Not fetched — **unverified** | Verify |
| **Favicondl / Icon Horse** (Art & Design) | Favicon (SVG/PNG/ICO) discovery for brand research | No, Yes, Yes | Not fetched — **unverified** | Verify |
| **Logoapi** (Business) | Free SVG company logos by domain; search by name; no signup | No, Yes, Yes | Not fetched — **unverified** | Verify trademark/usage rights |
| **Clearbit Logo** (Business) | Company logo discovery | `apiKey`, Yes, Unknown | Not fetched — **unverified** | Verify |
| **Lightdrift** (Photography) | Search 1.85M openly licensed images with license/attribution per result | `apiKey`, Yes, No | Not fetched — **unverified** | Attributions required per result |
| **Unsplash / Pexels / Pixabay / Shutterstock / Getty** (Photography) | Brand moodboard / stock imagery | `apiKey` or `OAuth`, Yes, Yes/Unknown | Not fetched — **unverified** | License/attribution differs by source |
| **AnswerLine / ContextFetch / Jina AI / Clair / GcrawlAI** (Development / ML) | Web + brand research | `apiKey` / No, Yes, Yes/Unknown/No | Not fetched — **unverified** | Some "No auth" research endpoints are rate-limited; verify |
| **Domainsdb.info / DigMyName / DotSweep / markerapi** (Business/Development) | Domain / trademark availability for brand checks | No or `apiKey`; some HTTP-only | Not fetched — **unverified** | "Free" checks are usually limited; trademark results not legal advice |

**Note:** fal.ai was **not found** in the fetched public-apis README; it is
covered from official docs in section (d). Google Fonts (used by the app's
`src/lib/typography.ts`) is likewise not a listed API entry in that README.

---

## (c) OpenCode skills installed into `.agents/skills/`

Source repo inspected: `https://github.com/benjaminasterA/antigravity-awesome-skills`
(raw `README.md`, `CATALOG.md`, GitHub tree API, `LICENSE`).

- README markets **889+ skills** and explicitly documents the **OpenCode path
  `.agents/skills/`** (opencode.ai/docs/skills), so the layout is compatible.
- `CATALOG.md` is generated (header says 2026-02-08) and lists the skill names.
- GitHub tree API confirms structure `skills/<name>/SKILL.md` (+ optional support
  files). `LICENSE` is present: **MIT, Copyright (c) 2026 Antigravity User**.
- GitHub API reports `fork: false` for `benjaminasterA/antigravity-awesome-skills`,
  but its README links to `sickn33/antigravity-awesome-skills` as the canonical
  upstream and badges/copyright differ. **Provenance is therefore ambiguous, but
  structure and license text are clear**, so a manual, audited subset was
  installed. No install script was run; `.opencode/` was never touched.
- A copy of the repo `LICENSE.txt` was placed in every installed skill folder
  to satisfy MIT notice requirements.

### Installed (exact files)

```text
.agents/skills/fal-generate/SKILL.md
.agents/skills/fal-generate/LICENSE.txt
.agents/skills/fal-image-edit/SKILL.md
.agents/skills/fal-image-edit/LICENSE.txt
.agents/skills/fal-upscale/SKILL.md
.agents/skills/fal-upscale/LICENSE.txt
.agents/skills/prompt-engineering/SKILL.md
.agents/skills/prompt-engineering/LICENSE.txt
.agents/skills/ui-ux-pro-max/SKILL.md
.agents/skills/ui-ux-pro-max/LICENSE.txt
.agents/skills/ui-ux-pro-max/scripts/core.py
.agents/skills/ui-ux-pro-max/scripts/design_system.py
.agents/skills/ui-ux-pro-max/scripts/search.py
.agents/skills/ui-ux-pro-max/data/charts.csv
.agents/skills/ui-ux-pro-max/data/colors.csv
.agents/skills/ui-ux-pro-max/data/icons.csv
.agents/skills/ui-ux-pro-max/data/landing.csv
.agents/skills/ui-ux-pro-max/data/products.csv
.agents/skills/ui-ux-pro-max/data/prompts.csv
.agents/skills/ui-ux-pro-max/data/react-performance.csv
.agents/skills/ui-ux-pro-max/data/styles.csv
.agents/skills/ui-ux-pro-max/data/typography.csv
.agents/skills/ui-ux-pro-max/data/ui-reasoning.csv
.agents/skills/ui-ux-pro-max/data/ux-guidelines.csv
.agents/skills/ui-ux-pro-max/data/web-interface.csv
.agents/skills/ui-ux-pro-max/data/stacks/flutter.csv
.agents/skills/ui-ux-pro-max/data/stacks/html-tailwind.csv
.agents/skills/ui-ux-pro-max/data/stacks/nextjs.csv
.agents/skills/ui-ux-pro-max/data/stacks/nuxt-ui.csv
.agents/skills/ui-ux-pro-max/data/stacks/nuxtjs.csv
.agents/skills/ui-ux-pro-max/data/stacks/react-native.csv
.agents/skills/ui-ux-pro-max/data/stacks/react.csv
.agents/skills/ui-ux-pro-max/data/stacks/shadcn.csv
.agents/skills/ui-ux-pro-max/data/stacks/svelte.csv
.agents/skills/ui-ux-pro-max/data/stacks/swiftui.csv
.agents/skills/ui-ux-pro-max/data/stacks/vue.csv
.agents/skills/nextjs-app-router-patterns/SKILL.md
.agents/skills/nextjs-app-router-patterns/LICENSE.txt
.agents/skills/nextjs-app-router-patterns/resources/implementation-playbook.md
.agents/skills/api-security-best-practices/SKILL.md
.agents/skills/api-security-best-practices/LICENSE.txt
.agents/skills/cc-skill-backend-patterns/SKILL.md
.agents/skills/cc-skill-backend-patterns/LICENSE.txt
```

### Per-skill audit notes

| Skill | Provenance in frontmatter / license | Dependencies | Security audit result |
| --- | --- | --- | --- |
| `fal-generate` | `source: fal-ai-community/skills/...`, `risk: safe`; repo MIT + LICENSE copied | None (22-line SKILL.md only) | No commands, network calls, credential access or destructive actions. **Stub only** — content just points to upstream; upstream raw URL returned 404 at check time, so treat as trigger vocabulary, not technical guidance. |
| `fal-image-edit` | Same as above | None | Same as above; stub, safe. |
| `fal-upscale` | Same as above | None | Same as above; stub, safe. |
| `prompt-engineering` | `source: community`, `risk: unknown`; repo MIT | None (176-line SKILL.md) | Pure prompt-engineering prose/examples; no shell/network/credential/destructive content. Safe. |
| `ui-ux-pro-max` | `source: community`, `risk: unknown`; repo MIT | **Python 3** stdlib only (`csv`, `json`, `re`, `math`, `pathlib`, `argparse`); local CSV data | Scripts read local files only — no network, subprocess, env/credential access, or writes/deletes. SKILL.md contains `brew install python3`, `sudo apt update && sudo apt install python3`, `winget install Python.Python.3.12` as **documentation for installing Python**, not auto-executed instructions. **Modification made:** 10 path references changed from `.claude/skills/ui-ux-pro-max/` to `.agents/skills/ui-ux-pro-max/` so commands resolve in this repo. `scripts/__pycache__/*.pyc` and unused binary font packs were not copied. |
| `nextjs-app-router-patterns` | `source: community`, `risk: unknown`; repo MIT | None (SKILL.md + one Markdown resource) | Prose/code examples only; no live commands. Safe. |
| `api-security-best-practices` | No frontmatter license/source field; repo MIT | None (909-line SKILL.md) | JWT/env-var code examples only (`process.env.JWT_SECRET` etc.); no credential harvesting, network calls or destructive actions. Safe. |
| `cc-skill-backend-patterns` | No frontmatter license/source field; repo MIT | None (589-line SKILL.md) | API/backend guidance with `process.env` examples; no live commands or exfiltration. Safe. |

### Catalogued but deliberately NOT installed

- `imagen` — relevant to image generation, but SKILL.md instructs running
  `scripts/generate_image.py`, which is **absent** from the repo tree; installing
  it would create broken references. Also requires `GEMINI_API_KEY`.
- `canvas-design` — creative direction / poster art, but depends on a large
  bundled `canvas-fonts/` binary directory and `LICENSE.txt` terms; not "small
  support files".
- `browser-automation` — content is truncated/garbled ("For scraping, yo",
  "Issue" placeholder rows); low quality.
- `webapp-testing`, `playwright-skill`, `e2e-testing-patterns` — relevant to
  browser verification, but reference helper scripts/examples not verified here;
  the project already has a Playwright/browser path via ECC and local tooling.
- `fal-platform`, `fal-workflow`, `fal-audio`, `imagen`, `blockrun`,
  `ui-ux-designer`, `brand-guidelines-*`, `design-md`, `prompt-engineer`,
  `prompt-engineering-patterns` — noted in the catalog but not needed for this
  upgrade or duplicative of installed skills.

---

## (d) Provider / model reference (official docs)

### OpenAI Images API — verified from official docs

Official URLs:
- Guide: https://developers.openai.com/api/docs/guides/image-generation
- Generate: https://developers.openai.com/api/reference/resources/images/methods/generate
- Edit: https://developers.openai.com/api/reference/resources/images/methods/edit
- Deprecations: https://developers.openai.com/api/docs/deprecations
- Model page (example): https://developers.openai.com/api/docs/models/gpt-image-2.6-flare
- Pricing: https://developers.openai.com/api/docs/pricing#image-generation

**Endpoints and auth**
- Generate: `POST https://api.openai.com/v1/images/generations`
- Edit: `POST https://api.openai.com/v1/images/edits`
- `Authorization: Bearer $OPENAI_API_KEY`, JSON body.
- Organization verification may be required before using GPT Image models.

**Currently supported model IDs (as of 2026-11-18)**
- `gpt-image-2.6-sunburst`, `gpt-image-2.6-flare` (newest; Sunburst = detailed
  visual work, Flare = fast iteration). Model page lists only the unsuffixed
  snapshot for 2.6 Flare.
- `gpt-image-2.5-sunburst`, `gpt-image-2.5-sunburst-2026-09-08`,
  `gpt-image-2.5-flare`, `gpt-image-2.5-flare-2026-09-08`.
- Still accepted but **deprecated**: `gpt-image-1.5`, `gpt-image-1-mini`,
  `chatgpt-image-latest` (all shut down **Dec 1, 2026**); `gpt-image-2` and
  `gpt-image-2-2026-04-21` (shut down **Feb 10, 2027**).
- **Retired already:** `gpt-image-1` (**Oct 23, 2026**); `dall-e-2` and
  `dall-e-3` (**May 12, 2026**). They appear in legacy enums/schema examples but
  no longer accept requests.

**Generate request shape** (key fields)
- `model` (explicit), `prompt` (max 32,000 chars), `n` (1–10, default 1),
  `background` (`transparent`/`opaque`/`auto`), `quality`, `size`,
  `output_format`, `output_compression` (0–100, webp/jpeg only), `moderation`
  (`auto`/`low`), `complexity` (`low`/`medium`/`high`; 2.6 default `high`, no
  separate fee), `stream` + `partial_images` (0–3), `safety_identifier` (≤128
  chars; replaces deprecated `user`), `svg`, `frame_count`/`frame_duration_ms`
  for GIF.
- Legacy-only fields: `response_format` (`url`/`b64_json`), `style`
  (`vivid`/`natural`) — unsupported for GPT Image models.

**Edit request shape** — `POST /v1/images/edits`
- `images`: array of `{ file_id }` or `{ image_url }` (URL or base64 data URL),
  1–16 inputs for GPT Image models; `prompt` (1–32,000 chars); `model`
  (default `gpt-image-2.5-sunburst`); optional `mask` (file_id/image_url),
  `markup` (transparent PNG overlay matched to first image; GPT Image 2.5;
  **cannot be combined with `mask`**), `input_fidelity` (`high`/`low`, model
  dependent), plus the same background/complexity/format/quality/size/stream
  fields. Legacy multipart `image[]=@file` form is also documented.

**Response / `b64_json` vs `url`**
- GPT Image models **always return base64** in `data[].b64_json` (default; no
  `response_format` needed). `data[].url` is only for legacy models using
  `response_format: "url"` and is explicitly **unsupported for GPT Image models**.
- Response also includes `usage` (image/text input+output token breakdown),
  `output_format`, `quality`, `size`, `background`, `safety_identifier`,
  `svg_usage` when SVG authoring is used.

**Sizes**
- Standard: `auto` (default), `1024x1024`, `1536x1024`, `1024x1536`.
- Arbitrary `WIDTHxHEIGHT` (e.g. `1536x864`) for `gpt-image-2*` and
  `gpt-image-2.5-*` models: both dimensions divisible by 16, aspect ratio 1:3–3:1,
  max `3840x2160`; above `2560x1440` is experimental.
- Legacy schema values `256x256`, `512x512`, `1792x1024`, `1024x1792` exist for
  retired models.

**Quality values**
- `auto` (default), `low`, `medium`, `high`; `xhigh` and `max` additionally for
  `gpt-image-2.5-sunburst`/`flare` (incl. 2026-09-08 snapshots) and the 2.6
  family. Legacy `standard`/`hd` appear only in the schema.

**`output_format` — including SVG**
- Values: `png` (default), `webp`, `jpeg`, `gif`, `svg` (GPT Image models only).
- **SVG:** `POST /v1/images/generations` with `output_format: "svg"`; requires
  `n: 1`; **no streaming, no partial images, no `output_compression`**; the API
  first renders a reference image (quality applies to it) then authors the SVG;
  decode `data[0].b64_json` as UTF-8 XML. The returned SVG is static vector
  content with **no scripts, external resources or embedded raster images** —
  which matches this project's self-contained SVG export requirement. **SVG model
  selection / SVG output requires project access** (reference: "requires a
  supported image model and project access"; supply `svg.model` only when SVG
  model selection is enabled). The **edit endpoint does not support SVG output**,
  and SVG is not a valid raster input for edits. Authoring is billed separately
  via `svg_usage`.
- **GIF:** `output_format: "gif"` on generate or edit; `frame_count` 2–16
  (default 9), `frame_duration_ms` 20–2000 (default 200, rounded to 10 ms);
  requires GIF preview access; no streaming/partial/masks/compression.

**Pricing / limits (from guide + model page)**
- GPT-Image-2.6: **$30 per 1M image output tokens** (text input $5/1M, cached
  $1.25/1M; image input $8/1M, cached $2/1M for 2.5/2.6).
- Each streamed partial image adds 100 image output tokens. Complex prompts may
  take up to 2 minutes; rate limits vary by usage tier.

### fal.ai — verified from official docs

Official URLs: https://fal.ai/docs/ , https://fal.ai/docs/documentation/model-apis/overview.md ,
https://fal.ai/docs/documentation/model-apis/authentication.md ,
https://fal.ai/docs/documentation/model-apis/pricing.md , https://fal.ai/models

- **Endpoints:** `POST https://queue.fal.run/{endpoint_id}` (queue, recommended
  for production) and `POST https://fal.run/{endpoint_id}` (synchronous). Also
  `fal.subscribe()`, `submit()`, streaming, WebSocket realtime for supported models.
- **Auth:** API key from https://fal.ai/dashboard/keys, sent as
  `Authorization: Key $FAL_KEY`; SDKs read `FAL_KEY` from env. `API` key preset
  is the recommended starting scope. **No key was extracted or used.**
- **Generation + editing:** both supported. Documented image model IDs (from
  official overview/examples): `fal-ai/nano-banana-2` (text-to-image),
  `fal-ai/nano-banana-2/edit`, `fal-ai/nano-banana-pro`,
  `fal-ai/flux-2-flex`, `fal-ai/recraft/v4/pro/text-to-image`,
  `fal-ai/flux-pro/kontext` (targeted edits), `fal-ai/flux/schnellen` (key test).
- **Paid status:** prepaid credits; per image or per megapixel for image models,
  per request/compute seconds otherwise. Server errors (HTTP ≥500) and queue
  time are not billed. **No general free tier documented** (there are free
  browser tools). Commercial-use permission is **per model license — unverified**;
  check each model page before shipping.

### Replicate — verified from official docs

Official URLs: https://replicate.com/docs ,
https://replicate.com/docs/topics/predictions/create-a-prediction ,
https://replicate.com/docs/topics/billing , https://replicate.com/black-forest-labs/flux-schnell

- **Endpoints:** `POST https://api.replicate.com/v1/predictions` (community
  models, version-based body `{"version": "...", "input": {...}}`),
  `POST https://api.replicate.com/v1/models/{owner}/{name}/predictions`
  (official models), and `.../v1/deployments/{id}/predictions`.
- **Auth:** `Authorization: Bearer $REPLICATE_API_TOKEN`.
- **Mode:** async by default (returns prediction ID; webhook via `webhook` +
  `webhook_events_filter`, or poll `urls.get`); sync with `Prefer: wait`
  (default 60 s, configurable `Prefer: wait=5`); `Cancel-After` deadline 5 s–24 h.
- **Generation/editing:** model-dependent, both available in the catalog.
  Confirmed model: `black-forest-labs/flux-schnell` (text-to-image, **Apache-2.0
  — commercial use permitted** per model README). `bytedance/seedance-1-pro`
  appears in official docs as a video model example.
- **Paid status:** pay-as-you-go compute time; public models bill only active
  time (setup/idle free); **select models have limited free trials** before
  billing is required. Failed runs are not charged for public models.

### Hugging Face Inference Providers — verified from official docs

Official URLs: https://huggingface.co/docs/inference-providers/index ,
https://huggingface.co/docs/inference-providers/pricing

- **Auth:** fine-grained HF token with "Make calls to Inference Providers"
  permission (`Authorization: Bearer $HF_TOKEN`).
- **Endpoints:** OpenAI-compatible `https://router.huggingface.co/v1/chat/completions`
  (chat **only**); image generation via `@huggingface/inference`
  `InferenceClient.textToImage()` / `text_to_image()` with automatic provider
  routing (`provider: "auto"` or a named provider such as `fal-ai`, `replicate`,
  `together`). Model suffix `:fastest` / `:cheapest` supported for chat.
- **Generation/editing:** generation confirmed with documented model
  `black-forest-labs/FLUX.1-dev`; editing support is **model-dependent —
  unverified**.
- **Paid status:** pay-as-you-go at provider price with **no HF markup**; free
  accounts get **no included monthly credits** (must purchase credits or
  subscribe to PRO). PRO/Team/Enterprise get $2 per seat/month of general compute
  credits. `hf-inference` bills compute time (example: 10 s at $0.00012/s =
  $0.0012); since July 2025 `hf-inference` focuses mostly on CPU tasks, so image
  generation is typically routed to partner providers.

---

## (e) Skills genuinely applicable to this upgrade

1. **`ui-ux-pro-max`** — highest value: local searchable data for style
   selection, color palettes, font pairings, prompt keywords and Next.js/Tailwind
   guidance. Maps directly onto color/typography/logo-direction work and can be
   used offline (no API key).
2. **`fal-generate` / `fal-image-edit` / `fal-upscale`** — correct trigger
   vocabulary for a fal.ai provider layer, but they are stubs; pair them with the
   official fal.ai endpoints/models in section (d).
3. **`prompt-engineering`** — useful for building stable brief → image-prompt
   templates and for evaluating prompt iterations.
4. **`nextjs-app-router-patterns`** — relevant to server components and route
   handlers the code worker will add for the provider layer.
5. **`cc-skill-backend-patterns` + `api-security-best-practices`** — relevant to
   API-route structure and to keeping provider keys server-only (matching the
   `AGENTS.md` rule that `src/server/providers/*` is the only credential reader).

For full coverage later (not installed, with reasons in section (c)): a clean
browser-automation/Playwright skill for the `/verify` step, and a creative-direction
skill with vetted small assets would complement this set.
