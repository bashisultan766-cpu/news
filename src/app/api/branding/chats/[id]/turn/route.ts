import { saveAsset } from "@/server/brandingStudio/assetStorage";
import { randomUUID } from "node:crypto";
import { brandingError } from "@/server/brandingStudio/http";
import { safeChatId } from "@/server/brandingStudio/studioChat/store";
import { runChatTurn } from "@/server/brandingStudio/studioChat/turn";
import { ASPECT_RATIOS, type AspectRatio } from "@/lib/brandingStudio/types";
import type {
  ChatAction,
  ChatTurnInput,
  ChatTurnResult,
  ReferenceImage,
} from "@/lib/brandingStudio/studioTypes";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { requireMutationAuth } from "@/server/auth";
import { validateBase64Image } from "@/server/imageValidation";
import { isRecord, oneOf, stringList, text } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTIONS: readonly ChatAction[] = [
  "auto", "greeting", "general-chat", "brand-consultation", "brainstorm-names",
  "brand-discovery", "create-brand", "create-brands", "regenerate-logos",
  "regenerate-logo", "customize-logo", "customize-asset", "lock-logo", "social",
  "naming-new-round", "naming-direction", "reject-name",
  "confirm-name", "approve-logo-generation", "approve-master-logo", "approve-full-branding", "retry-stage",
];

const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_REFERENCE_BASE64 = 6_000_000;

function parseReference(value: unknown): ReferenceImage | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const mimeType = typeof row.mimeType === "string" ? row.mimeType.toLowerCase() : "";
  const base64 = typeof row.base64 === "string" ? row.base64.trim() : "";
  if (!IMAGE_MIMES.has(mimeType) || !base64 || base64.length > MAX_REFERENCE_BASE64) return undefined;
  try {
    const image = validateBase64Image(base64, mimeType, {
      maxBytes: 6_000_000,
      maxWidth: 6000,
      maxHeight: 6000,
      allowAnimated: false,
    });
    return {
      base64: Buffer.from(image.bytes).toString("base64"),
      mimeType: image.mime,
    };
  } catch {
    // An invalid reference is dropped; the turn proceeds without pretending it
    // was used. The route never writes unvalidated bytes.
    return undefined;
  }
}

function parseTurn(body: unknown): ChatTurnInput | null {
  const root = isRecord(body) ? body : {};
  const message = text(root.message, "", 4000);
  if (!message && root.action !== "lock-logo") return null;
  const action = oneOf(root.action, ACTIONS, "auto");
  const ratios = Array.isArray(root.ratios)
    ? root.ratios
        .filter((ratio): ratio is AspectRatio =>
          typeof ratio === "string" && (ASPECT_RATIOS as readonly string[]).includes(ratio),
        )
        .slice(0, 4)
    : [];
  const brandNames = stringList(root.brandNames, 10)
    .map((name) => name.replace(/\s+/g, " ").trim().slice(0, 60))
    .filter(Boolean);
  const referenceImage = parseReference(root.referenceImage);
  return {
    message: message || "Lock the selected logo.",
    action,
    ...(typeof root.editMessageId === "string" && root.editMessageId.trim()
      ? { editMessageId: text(root.editMessageId, "", 100) }
      : {}),
    ...(brandNames.length ? { brandNames } : {}),
    ...(typeof root.brandId === "string" ? { brandId: text(root.brandId, "", 100) } : {}),
    ...(typeof root.logoId === "string" ? { logoId: text(root.logoId, "", 100) } : {}),
    ...(typeof root.assetId === "string" ? { assetId: text(root.assetId, "", 100) } : {}),
    ...(typeof root.assetKind === "string" ? { assetKind: oneOf(root.assetKind, ["logo", "collateral", "post"] as const, "logo") } : {}),
    ...(typeof root.assetEdit === "string" ? { assetEdit: text(root.assetEdit, "", 1000) } : {}),
    ...(typeof root.products === "string" ? { products: text(root.products, "", 300) } : {}),
    ...(typeof root.market === "string" ? { market: text(root.market, "", 120) } : {}),
    ...(Number.isFinite(root.logoCount)
      ? { logoCount: Math.max(1, Math.min(10, Math.floor(Number(root.logoCount)))) }
      : {}),
    ...(referenceImage ? { referenceImage } : {}),
    ...(ratios.length ? { ratios } : {}),
    ...(typeof root.audience === "string" ? { audience: text(root.audience, "", 200) } : {}),
    ...(typeof root.facilities === "string" ? { facilities: text(root.facilities, "", 400) } : {}),
  };
}

/**
 * POST /api/branding/chats/[id]/turn — SSE harness turn.
 *
 * Emits `trace` and `stage` frames while the six agents run, then a single
 * `result` frame containing the persisted chat and the new assistant message.
 * Errors are fixed, key-free strings.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`branding-chat-turn:${clientKey(request)}`, 8, 60_000);
  if (!guard.allowed) {
    return Response.json(
      { error: "Too many requests. Wait a moment before the next run." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }

  const { id } = await context.params;
  if (!safeChatId(id)) return Response.json({ error: "Invalid chat id." }, { status: 400 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const input = parseTurn(body);
  if (!input) {
    return Response.json({ error: "Write a message with at least one character." }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const abort = new AbortController();
  // Every frame carries this identity so the client can discard late frames
  // from an aborted turn or a different chat/brand.
  const generation = `turn_${randomUUID()}`;
  const identity = { chatId: id, generation };
  const onAbort = (): void => abort.abort();
  request.signal.addEventListener("abort", onAbort, { once: true });

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (event: string, data: unknown): void => {
        if (closed) return;
        try {
          // Attach turn identity to every frame automatically. Late frames from
          // an aborted turn and frames from another chat are always rejectable.
          const payload = data && typeof data === "object" && !Array.isArray(data)
            ? { ...identity, ...(data as Record<string, unknown>) }
            : data;
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`));
        } catch {
          closed = true;
        }
      };
      const heartbeat = setInterval(() => {
        if (!closed) {
          try {
            controller.enqueue(encoder.encode(": ping\n\n"));
          } catch {
            closed = true;
          }
        }
      }, 15_000);

      void runChatTurn(id, input, {
        save: (bytes, mime, kind, meta) => saveAsset(bytes, mime, kind, meta),
        signal: abort.signal,
        emit: (event) => {
          if (event.type === "trace") send("trace", event);
          else if (event.type === "stage") send("stage", { stage: event.stage, message: event.message });
          else if (event.type === "progress") send("progress", {
            percent: event.percent,
            label: event.label,
            completedLogos: event.completedLogos,
            totalLogos: event.totalLogos,
            ...(event.done !== undefined ? { done: event.done } : {}),
            ...(event.total !== undefined ? { total: event.total } : {}),
            ...(event.failed !== undefined ? { failed: event.failed } : {}),
            ...(event.brandId ? { brandId: event.brandId } : {}),
          });
          else if (event.type === "chat_ack") send("chat_ack", { message: event.message });
          else if (event.type === "brand_dna") {
            const brandRecord = event.brand as { id?: unknown } | null | undefined;
            send("brand_dna", {
              brand: event.brand,
              brandId: typeof brandRecord?.id === "string" ? brandRecord.id : undefined,
            });
          }
          else if (event.type === "logo_ready") send("logo_ready", {
            brandId: event.brandId, logo: event.logo, index: event.index, total: event.total,
          });
          else if (event.type === "logo_failed") send("logo_failed", {
            brandId: event.brandId, logoId: event.logoId, index: event.index, total: event.total, message: event.message,
            ...(event.technique ? { technique: event.technique } : {}),
            ...(event.label ? { label: event.label } : {}),
            ...(event.conceptName ? { conceptName: event.conceptName } : {}),
          });
          else if (event.type === "collateral_ready") send("collateral_ready", {
            brandId: event.brandId, collateral: event.collateral, index: event.index, total: event.total,
          });
          else if (event.type === "collateral_failed") send("collateral_failed", {
            brandId: event.brandId, assetId: event.assetId, index: event.index, total: event.total, message: event.message,
            ...(event.kind ? { kind: event.kind } : {}),
            ...(event.label ? { label: event.label } : {}),
            ...(event.conceptName ? { conceptName: event.conceptName } : {}),
          });
          else if (event.type === "asset_updated") send("asset_updated", {
            brandId: event.brandId, kind: event.kind, asset: event.asset, version: event.version,
          });
          else if (event.type === "workflow") send("workflow", {
            brandId: event.brandId, workflow: event.workflow, message: event.message,
          });
          else if (event.type === "complete") send("complete", { message: event.message, brandId: event.brandId });
        },
      })
        .then((result: ChatTurnResult) => send("result", result))
        .catch(async (error: unknown) => {
          // Key-free server-side diagnostic BEFORE the client-safe mask hides it.
          const detail = error && typeof error === "object"
            ? (error as { kind?: unknown; status?: unknown; message?: unknown })
            : {};
          const kind = typeof detail.kind === "string" ? detail.kind : "error";
          const parsedStatus = Number(detail.status);
          const status = Number.isFinite(parsedStatus) ? parsedStatus : undefined;
          const rawMessage = error instanceof Error
            ? error.message
            : typeof detail.message === "string" ? detail.message : "unknown";
          const logMessage = rawMessage
            .replace(/[a-f0-9]{32}/gi, "[redacted-id]")
            .replace(/\b(?:AIza|sk-)[-_a-zA-Z0-9]{8,}\b/g, "[redacted-key]")
            .slice(0, 300);
          console.error("branding.chat.turn.failed", { chatId: id, kind, status, message: logMessage });
          const response = brandingError(error);
          const payload: unknown = await response.json().catch(() => ({}));
          const message =
            isRecord(payload) && typeof payload.error === "string"
              ? payload.error
              : "We couldn't complete that request. Please try again.";
          send("error", { message });
        })
        .finally(() => {
          request.signal.removeEventListener("abort", onAbort);
          clearInterval(heartbeat);
          if (!closed) {
            try {
              send("done", { ok: true });
            } catch {
              /* already closed */
            }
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
      abort.abort();
      request.signal.removeEventListener("abort", onAbort);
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
