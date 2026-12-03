import { NextResponse } from "next/server";
import type { NameCheckEvent, NameCheckRequest } from "@/lib/nameChecker/types";
import { runNameCheck, NameCheckInputError } from "@/server/nameChecker";
import { brandingError } from "@/server/brandingStudio/http";
import { withTenAlternatives } from "@/server/brandingStudio/nameSuggestions";
import { CHECK_TLDS } from "@/lib/nameChecker/types";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { requireMutationAuth } from "@/server/auth";
import { isRecord, stringList, text } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Studio default: six global TLDs plus regional .pk presence for Pakistan briefs. */
const DEFAULT_TLDS: string[] = ["com", "co", "io", "ai", "pk", "ae"];
const ALLOWED_TLDS = new Set<string>(CHECK_TLDS);

function parseTlds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) return [...DEFAULT_TLDS];
  const seen = new Set<string>();
  const tlds: string[] = [];
  for (const raw of stringList(value, 8)) {
    const tld = raw.toLowerCase().replace(/^\.+/, "");
    if (!ALLOWED_TLDS.has(tld) || seen.has(tld)) continue;
    seen.add(tld);
    tlds.push(tld);
  }
  return tlds.length > 0 ? tlds : [...DEFAULT_TLDS];
}

function parseRequest(body: unknown): NameCheckRequest & { description?: string } {
  const input = isRecord(body) ? body : {};
  return {
    name: text(input.name, "", 80),
    tlds: parseTlds(input.tlds),
    force: input.force === true,
    description: text(input.description, "", 2000),
  };
}

function honestError(error: unknown): string {
  if (error instanceof NameCheckInputError) return error.message;
  return "The name check could not be completed. No result was fabricated.";
}

export async function POST(request: Request) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`branding-names-check:${clientKey(request)}`, 6, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many name checks. Wait a moment." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const input = parseRequest(body);
  if (input.name.length < 2) {
    return NextResponse.json({ error: "Enter a brand name with at least 2 characters." }, { status: 400 });
  }

  const url = new URL(request.url);
  const wantsStream =
    (request.headers.get("accept") ?? "").includes("text/event-stream") ||
    url.searchParams.get("stream") === "1";

  if (!wantsStream) {
    try {
      const report = await runNameCheck(input, { signal: request.signal });
      if (report.verdict !== "taken") return NextResponse.json(report);
      return NextResponse.json(await withTenAlternatives(report, {
        signal: request.signal,
        description: input.description,
      }));
    } catch (error) {
      if (error instanceof NameCheckInputError) {
        return NextResponse.json({ error: honestError(error) }, { status: 400 });
      }
      return brandingError(error);
    }
  }

  const encoder = new TextEncoder();
  const abortController = new AbortController();
  const onRequestAbort = (): void => abortController.abort();
  request.signal.addEventListener("abort", onRequestAbort, { once: true });
  if (request.signal.aborted) onRequestAbort();
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let closed = false;
  let ordered: Promise<void> = Promise.resolve();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown): void => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };

      const emit = (event: NameCheckEvent): void => {
        if (event.type === "stage") {
          send("stage", event.stage);
        } else if (event.type === "error") {
          send("error", { message: event.message });
        } else if (event.type === "report") {
          // Pad alternatives before the report reaches the client, and before
          // `done` is emitted, so the stream stays internally consistent.
          ordered = ordered.then(async () => {
            const padded = event.report.verdict === "taken"
              ? await withTenAlternatives(event.report, {
                  signal: abortController.signal,
                  description: input.description,
                })
              : event.report;
            send("report", padded);
          });
        } else if (event.type === "done") {
          ordered = ordered.then(() => { send("done", { id: event.id }); });
        }
      };

      heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          closed = true;
        }
      }, 15_000);

      void runNameCheck(input, { emit, signal: abortController.signal })
        .catch((error: unknown) => {
          ordered = ordered.then(() => {
            if (!abortController.signal.aborted) send("error", { message: honestError(error) });
          });
        })
        .finally(async () => {
          await ordered;
          request.signal.removeEventListener("abort", onRequestAbort);
          if (heartbeat) clearInterval(heartbeat);
          if (!closed) {
            closed = true;
            try {
              controller.close();
            } catch {
              /* already closed */
            }
          }
        });
    },
    cancel() {
      closed = true;
      abortController.abort();
      request.signal.removeEventListener("abort", onRequestAbort);
      if (heartbeat) clearInterval(heartbeat);
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
