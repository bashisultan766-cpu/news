# Unified Image Prompting

Primary model: `GEMINI_IMAGE_MODEL` (default `gemini-2.5-flash-image`) through the
15-key Gemini rotation pool. High-detail fallback: `@cf/black-forest-labs/flux-2-dev`
at 20 steps through the 15-account Cloudflare pool. Prompts are one dense English
paragraph of physical construction, never keyword soup.

## 1. Prompt architecture

Write **one dense paragraph, 55–95 words**, in this order:

1. **Object** — one logo mark or one real physical collateral object.
2. **Construction** — exact silhouette, shared strokes, erasures, counter cuts,
   substrate and finish. No micro-unit math ("1x1 unit placement") — the image model cannot
   render it.
3. **Colour plan** — only 2–3 exact Brand DNA hexes, each with one visible job:
   one flat background, one primary mark, at most one accent. Never dump the
   full palette; never use off-palette, `#1A1A1A` or `#F9F9F9` substitutes.
4. **Background** — a pure flat Brand DNA field for logos; one Brand DNA studio
   backdrop hex (Background / Secondary / Dark role) for collateral.
5. **Lighting / material** — collateral only: matte/uncoated/laminate finish,
   blind deboss or spot-UV, soft directional key light, grounded contact shadow.
6. **Frame** — logos: mark fills 55–65% of frame, centred, crisp flat edges.
   Collateral: three-quarter hero on an architectural plinth (box/shopper) or
   90° overhead flat-lay (stickers-tags/stationery), clean negative space.
7. **Negatives** — short and specific: no text (icon-only), no tiny body copy,
   no barcodes, no QR codes, no garbled letters, no gradient, no 3D, no shadow,
   no watermark, no mockup clutter, no off-brand pastel backdrop.

## 2. Model behaviour

- the image model follows concrete nouns and spatial relations; it ignores strategy
  language ("ownable", "premium ecosystem", "synergy").
- Text rendering is unreliable. Icon-only lanes contain NO text at all. For
  wordmark/modular-emblem, spell the exact brand name in double quotes ONCE —
  `bold clean custom typography reading "BrandName"` — wide clean letter-spacing,
  zero taglines, zero subtext, zero decorative clutter.
- Never ask for a named font. Describe letterform properties instead: "wide
  grotesk, flat terminals, one cut terminal".
- Prefer one confident silhouette that survives 16px over detail and ornament.

## 3. Logo prompt template

> A single [technique] logo mark for [brand], [one bold silhouette with one
> erased counter], exact [primary hex] on a flat [background hex] field, one
> optional [accent hex] cut, centred at 60% of the frame, razor-sharp flat vector
> edges, optical balance, no text, no gradient, no 3D bevel, no shadow, no
> watermark, no mockup.

Use 2–3 palette hex values maximum. State which is the mark and which is the
field. Beat real competitors by rejecting their dated clichés and owning the
locked differentiation.

## 4. Revision prompts

- Start with the user's requested change: "matte emerald #0F4D3A mark on bone
  #F4EFE6".
- Describe only the new geometry; never append the old prompt.
- Preserve the concept; strip conflicting old colours. One palette per image.

## 5. Social prompt template

> A [ratio] social campaign poster for [brand], [layout], one bold focal subject,
> [brand supergraphic] used as a frame/field, 2–3 exact Brand DNA hexes, editorial
> hierarchy with clean empty headline space, flat graphic design, crisp edges,
> no flyer clutter, no gibberish text, no watermark.

## 6. Packaging prompt template

> A minimal studio photograph of the REAL [category-correct object] for [brand],
> [authentic substrate and finish], 2–3 exact Brand DNA object hexes, one crisp
> geometric mark/supergraphic by blind deboss or matte screenprint, at most the
> exact brand name once in clean bold type, [three-quarter plinth hero | 90°
> overhead flat-lay], soft directional key light, grounded contact shadow, matte
> [Brand DNA backdrop hex] studio backdrop, no tiny text, no barcodes, no QR
> codes, no garbled letters, no off-brand pastel backdrop, no phone box.

## 7. Anti-patterns

- A brand name typed in a coloured square; a stock icon; a letter in a circle.
- Keyword lists: "logo, modern, luxury, vector, 4k, award winning".
- Gradients, neon, chrome, bevels, lens flares, fake shadows.
- Tiny subtext, fake barcodes, QR codes, lorem ipsum, cluttered micro-labels.
- Generic smartphone boxes, plain office folders, pastel pink/peach backdrops.
- Reusing one prompt for six concepts.

## 8. Failure handling

If the critic rejects a prompt, rewrite it from scratch using the critic's exact
issues and refined reference — never append "make it better". If all Cloudflare
accounts are exhausted, report the honest quota error; never fabricate an image.
