/** Spread 08 — social campaign evidence, usage rules and approval governance. */

import type { ChatBrand } from "@/lib/brandingStudio/studioTypes";
import { Label, Spread, paletteHex, type BookLogo } from "./shared";

export default function SocialGovernanceSpread({ brand, logo }: { brand: ChatBrand; logo: BookLogo }) {
  const dna = brand.dna;
  const accent = paletteHex(dna, /accent/i, "#2F7A63");
  const posts = brand.socialPosts.filter((post) => post.status === "ok" && post.asset);
  const locked = brand.logos.find((item) => item.id === brand.lockedLogoId);
  const lockedAt = brand.lockedAt
    ? new Date(brand.lockedAt).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })
    : "Not yet approved";

  return (
    <Spread id="bb-social-governance" index="08" title="Social campaign & governance">
      <div>
        <Label>Social campaign · exact master mark</Label>
        {posts.length ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {posts.slice(0, 6).map((post) => (
              <figure key={post.id} className="brand-book-avoid-break border border-[#161811]/10 p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={post.asset!.url} alt={post.layout} className="aspect-square w-full border border-[#161811]/5 object-cover" />
                <figcaption className="mt-2">
                  <p className="text-[10px] font-semibold">{post.layout} · {post.ratio}</p>
                  <p className="mt-1 text-[9px] leading-relaxed text-[#161811]/60">{post.headline}</p>
                  <p className="mt-1 text-[9px]" style={{ color: accent }}>{post.hashtags.join(" ")}</p>
                </figcaption>
              </figure>
            ))}
          </div>
        ) : (
          <p className="mt-4 border border-dashed border-[#161811]/20 p-6 text-center text-[11px] text-[#161811]/55">
            No social campaign has been generated yet.
          </p>
        )}
      </div>

      <div>
        <Label>Governance & approval record</Label>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="brand-book-avoid-break border border-[#161811]/10 p-4">
            <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#161811]/55">Locked master logo</p>
            <div className="mt-3 flex items-center gap-3">
              {logo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={logo.url} alt={logo.label} className="h-14 w-14 border border-[#161811]/10 object-contain" />
              ) : null}
              <div>
                <p className="text-[12px] font-semibold">{locked?.conceptName || brand.profile.name}</p>
                <p className="mt-1 text-[10px] text-[#161811]/60">Approved {lockedAt}</p>
              </div>
            </div>
            <p className="mt-3 text-[10px] leading-relaxed text-[#161811]/60">
              The locked master is immutable. Later assets are generated against its actual image reference, not a text description.
            </p>
          </div>
          <div className="brand-book-avoid-break border border-[#161811]/10 p-4">
            <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#161811]/55">Usage rules</p>
            <ul className="mt-3 list-disc space-y-1 pl-4 text-[10px] leading-relaxed">
              <li>Keep the clear space defined in the logo system; never crop the mark.</li>
              <li>Use the exact palette hexes — no recolouring outside the approved system.</li>
              <li>Do not stretch, rotate, outline or add effects to the master logo.</li>
              <li>Regenerate dependent assets when the master changes; do not hand-edit approvals.</li>
            </ul>
          </div>
        </div>
        <p className="mt-5 text-[10px] leading-relaxed text-[#161811]/55">
          This book is a working design system, not legal clearance. Confirm trademark, domain and sector-specific claims with the relevant authorities before publication.
        </p>
      </div>
    </Spread>
  );
}
