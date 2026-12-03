import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Markdown from "../Markdown";

describe("chat Markdown renderer", () => {
  it("renders bold and numbered lists with zero raw asterisks", () => {
    const html = renderToStaticMarkup(
      Markdown({ content: "1. **Velox Peak** — modern paint\n2. **Shift Metric** — precise tools" }),
    );
    expect(html).toContain("<strong");
    expect(html).toContain(">Velox Peak</strong>");
    expect(html).toContain(">Shift Metric</strong>");
    expect(html).not.toContain("**");
    expect(html).toContain("<ol");
  });

  it("renders verification group labels and italics safely", () => {
    const html = renderToStaticMarkup(
      Markdown({ content: "**Verified Unique**\n1. *Velox Peak* — clear\n\n**Unverified / Needs Review**\n2. Shift Metric — overlap" }),
    );
    expect(html).toContain("Verified Unique");
    expect(html).toContain("<em");
    expect(html).toContain(">Velox Peak</em>");
    expect(html).not.toContain("**");
    expect(html).not.toContain("<script");
  });
});
