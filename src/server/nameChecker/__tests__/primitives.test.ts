import { describe, expect, it } from "vitest";
import {
  extractResultUrl,
  looksBlocked,
  parseDuckDuckGoHtml,
  searchDuckDuckGo,
} from "../ddg";
import { lookupDns } from "../dns";
import { checkDomainViaRdap } from "../rdap";
import { createThrottle } from "../throttle";

const FIXTURE = `
<div class="result results_links">
  <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Facme.example%2Fabout&amp;rut=abc">Acme &amp; Co.</a>
  <a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Facme.example%2Fabout">Acme builds <b>tools</b> for teams.</a>
</div>
<div class="result results_links">
  <a rel="nofollow" class="result__a" href="https://other.example/page">Other brand</a>
  <div class="result__snippet">A different company.</div>
</div>
<div class="result results_links">
  <a rel="nofollow" class="result__a" href="https://other.example/page">Duplicate</a>
</div>
`;

describe("DuckDuckGo parser", () => {
  it("extracts titles, redirect URLs and snippets", () => {
    const results = parseDuckDuckGoHtml(FIXTURE);
    expect(results).toHaveLength(2);
    expect(results[0]?.title).toBe("Acme & Co.");
    expect(results[0]?.url).toBe("https://acme.example/about");
    expect(results[0]?.snippet).toBe("Acme builds tools for teams.");
    expect(results[1]?.url).toBe("https://other.example/page");
    expect(results[1]?.snippet).toBe("A different company.");
  });

  it("rejects non-http and internal DuckDuckGo links", () => {
    expect(extractResultUrl("javascript:alert(1)")).toBeNull();
    expect(extractResultUrl("https://duckduckgo.com/settings")).toBeNull();
    expect(extractResultUrl("//duckduckgo.com/l/?uddg=https%3A%2F%2Facme.example")).toBe(
      "https://acme.example/",
    );
  });

  it("detects CAPTCHA and anomaly pages", () => {
    expect(looksBlocked('<div id="anomaly-modal">')).toBe(true);
    expect(looksBlocked("Please complete the CAPTCHA")).toBe(true);
    expect(looksBlocked("<html><body>normal results</body></html>")).toBe(false);
  });

  it("reports HTTP 202 and 429 as blocked without fabricating results", async () => {
    const blocked = (async () =>
      new Response("", { status: 202 })) as unknown as typeof fetch;
    const result = await searchDuckDuckGo("acme", { fetchImpl: blocked });
    expect(result.status).toBe("blocked");
    expect(result.results).toEqual([]);
  });

  it("returns parsed results from a successful response", async () => {
    const ok = (async () =>
      new Response(FIXTURE, {
        status: 200,
        headers: { "content-type": "text/html" },
      })) as unknown as typeof fetch;
    const result = await searchDuckDuckGo("acme", { fetchImpl: ok });
    expect(result.status).toBe("ok");
    expect(result.results).toHaveLength(2);
  });
});

describe("RDAP domain checks", () => {
  const json = (body: unknown, status: number): typeof fetch =>
    (async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/rdap+json" },
      })) as unknown as typeof fetch;

  it("reports a 404 as an available, confirmed answer", async () => {
    const result = await checkDomainViaRdap("acme.test", "com", {
      fetchImpl: json({ ldhName: "acme.test" }, 404),
    });
    expect(result.status).toBe("available");
    expect(result.confirmed).toBe(true);
    expect(result.method).toBe("rdap");
  });

  it("reports a 200 with a record as registered with registrar and expiry", async () => {
    const result = await checkDomainViaRdap("acme.test", "com", {
      fetchImpl: json(
        {
          status: ["active"],
          entities: [
            {
              roles: ["registrar"],
              vcardArray: ["vcard", [["fn", {}, "text", "Example Registrar"]]],
            },
          ],
          events: [{ eventAction: "expiration", eventDate: "2030-01-01T00:00:00Z" }],
        },
        200,
      ),
    });
    expect(result.status).toBe("registered");
    expect(result.confirmed).toBe(true);
    expect(result.registrar).toBe("Example Registrar");
    expect(result.expires).toBe("2030-01-01T00:00:00Z");
  });

  it("keeps reserved and rate-limited answers honest", async () => {
    const reserved = await checkDomainViaRdap("acme.test", "com", {
      fetchImpl: json({ status: ["reserved"] }, 404),
    });
    expect(reserved.status).toBe("reserved");
    expect(reserved.confirmed).toBe(true);

    const limited = await checkDomainViaRdap("acme.test", "com", {
      fetchImpl: json({ code: 429 }, 429),
    });
    expect(limited.status).toBe("unverified");
    expect(limited.confirmed).toBe(false);
    expect(limited.note).toContain("Unverified");
  });

  it("rejects malformed domains without making a request", async () => {
    let called = false;
    const result = await checkDomainViaRdap("not_a_domain", "com", {
      fetchImpl: (async () => {
        called = true;
        throw new Error("should not fetch");
      }) as unknown as typeof fetch,
    });
    expect(called).toBe(false);
    expect(result.status).toBe("unverified");
  });

  it("degrades .pk / .com.pk to unverified when RDAP is unavailable without throwing", async () => {
    const failing = (async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;

    await expect(
      checkDomainViaRdap("acme.pk", "pk", { fetchImpl: failing }),
    ).resolves.toMatchObject({ status: "unverified", confirmed: false });

    await expect(
      checkDomainViaRdap("acme.com.pk", "com.pk", { fetchImpl: failing }),
    ).resolves.toMatchObject({ status: "unverified", confirmed: false });
  });
});

describe("DNS fallback", () => {
  it("returns a cancelled note when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await lookupDns("acme.test", { signal: controller.signal });
    expect(result.hasRecords).toBe(false);
    expect(result.note).toBe("The check was cancelled.");
  });

  it("never claims availability when no records exist", async () => {
    const result = await lookupDns("acme.test", { timeoutMs: 150 });
    expect(typeof result.hasRecords).toBe("boolean");
    expect(result.note.toLowerCase()).toContain("unverified");
  });
});

describe("RDAP throttle", () => {
  it("waits for the sliding window before exceeding the limit", async () => {
    let time = 0;
    const sleeps: number[] = [];
    const throttle = createThrottle({
      limit: 2,
      windowMs: 1_000,
      minIntervalMs: 0,
      maxConcurrent: 2,
      now: () => time,
      sleep: async (ms) => {
        sleeps.push(ms);
        time += ms;
      },
    });

    const order: number[] = [];
    await Promise.all(
      [0, 1, 2].map(async (index) => {
        await throttle.acquire();
        order.push(index);
        throttle.release();
      }),
    );

    expect(order).toEqual([0, 1, 2]);
    expect(sleeps.length).toBeGreaterThan(0);
    expect(time).toBeGreaterThanOrEqual(1_000);
  });

  it("releases the concurrency slot when a task throws", async () => {
    let time = 0;
    const throttle = createThrottle({
      limit: 10,
      windowMs: 1_000,
      minIntervalMs: 0,
      maxConcurrent: 1,
      now: () => time,
      sleep: async (ms) => {
        time += ms;
      },
    });

    await expect(
      throttle.run(async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    await expect(throttle.run(async () => "ok")).resolves.toBe("ok");
  });
});
