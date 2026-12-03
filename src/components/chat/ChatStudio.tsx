"use client";

/** Chat-first Brand Forge studio. Each chat is a fully isolated workspace. */

import { cloneElement, useState } from "react";
import type { AspectRatio } from "@/lib/brandingStudio/types";
import type { ChatSession, ChatTurnInput, NameCandidate, ReferenceImage } from "@/lib/brandingStudio/studioTypes";
import ChatSidebar from "./ChatSidebar";
import ChatThread from "./ChatThread";
import Composer from "./Composer";
import BrandWorkspace from "./BrandWorkspace";
import { useChatStudio, type ChatStudioApi } from "./useChatStudio";

type WorkspaceProps = {
  studio: ChatStudioApi;
  chat: ChatSession;
};

/** Local state lives here so switching chats remounts a pristine workspace. */
function ChatWorkspace({ studio, chat }: WorkspaceProps) {
  const [draft, setDraft] = useState("");
  const [referenceImage, setReferenceImage] = useState<ReferenceImage | null>(null);
  const [logoCount, setLogoCount] = useState(6);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [activeVersion, setActiveVersion] = useState(0);
  const staticBrand = chat.brands.find((item) => item.id === chat.activeBrandId) ?? chat.brands[0] ?? null;
  const brand = studio.liveBrands[staticBrand?.id ?? ""] ?? staticBrand;

  /** Drafts and references are restored when a turn fails — nothing is lost. */
  const submit = async (text?: string) => {
    const message = (text ?? draft).trim();
    if (!message && !referenceImage) return;
    const image = referenceImage;
    setDraft("");
    setReferenceImage(null);
    const ok = await studio.send({
      message: message || "Use the attached visual reference as the creative direction.",
      action: "auto",
      logoCount,
      ...(brand ? { brandId: brand.id } : {}),
      ...(image ? { referenceImage: image } : {}),
    });
    if (!ok) {
      setDraft(message);
      if (image) setReferenceImage(image);
    }
  };

  const buildName = async (candidate: NameCandidate) => {
    // Clicking "Build" is explicit consent to proceed with a name that the live
    // check could not clear; the honest review badge stays visible on the card.
    const consent = candidate.verification === "verified-unique" ? "" : " Use it anyway.";
    const message = `${candidate.name}. ${candidate.positioning}.${consent}`;
    const ok = await studio.send({
      message,
      action: "create-brand",
      brandNames: [candidate.name],
      logoCount,
      ...(brand ? { brandId: brand.id } : {}),
      ...(referenceImage ? { referenceImage } : {}),
    });
    if (!ok) setDraft(message);
  };

  const sendAction = (input: {
    message: string;
    action: "regenerate-logos" | "customize-logo" | "lock-logo" | "social" | "confirm-name" | "approve-logo-generation" | "approve-master-logo" | "approve-full-branding";
    logoId?: string;
    ratios?: AspectRatio[];
  }) => {
    if (!brand) return;
    void studio.send({
      message: input.message,
      action: input.action,
      brandId: brand.id,
      ...(input.logoId ? { logoId: input.logoId } : {}),
      ...(input.ratios ? { ratios: input.ratios } : {}),
    });
  };

  const workspaceProps = {
    chat,
    brand,
    busy: studio.busy,
    progress: studio.progress,
    onSelectBrand: (id: string) => void studio.selectBrand(id),
    onCustomize: (logoId: string, note: string) => sendAction({ message: note, action: "customize-logo", logoId }),
    onLockLogo: (logoId: string) =>
      sendAction({ message: "Lock this as the official logo.", action: "lock-logo", logoId }),
    onRegenerateSet: () =>
      sendAction({ message: `Refresh all ${logoCount} logo directions.`, action: "regenerate-logos" }),
    onSocial: (ratios: AspectRatio[]) =>
      sendAction({ message: `Create social posts for ${ratios.join(", ")}.`, action: "social", ratios }),
    selectedAssetId,
    activeVersion,
    onSelectAsset: (id: string | null) => { setSelectedAssetId(id); setActiveVersion(0); },
    onVersion: setActiveVersion,
    onEditAsset: (assetId: string, kind: "logo" | "collateral" | "post", note: string) => {
      if (!brand) return;
      void studio.send({
        message: note,
        action: "customize-asset",
        brandId: brand.id,
        assetId,
        assetKind: kind,
        assetEdit: note,
      });
    },
    onRetryAsset: (brandId: string, kind: "logo" | "collateral", assetId: string) =>
      void studio.retryAsset(brandId, kind, assetId),
    onApproval: (
      action: "confirm-name" | "approve-logo-generation" | "approve-master-logo" | "approve-full-branding",
      message: string,
    ) => void studio.send({ message, action, ...(brand ? { brandId: brand.id } : {}) }),
    retryingIds: studio.retryingIds,
    retryErrors: studio.retryErrors,
    dismissRetryError: studio.dismissRetryError,
  };

  return (
    <main className="flex min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.06] px-3 py-2 lg:hidden">
        <button type="button" className="rounded-lg px-2 py-1 text-[12px] text-fog" onClick={() => setCanvasOpen(true)}>Workspace</button>
        <p className="min-w-0 flex-1 truncate text-center text-[12px] text-chalk">{chat.title}</p>
        <span className="w-14" />
      </div>

      <div className="grid min-h-0 flex-1 xl:grid-cols-[minmax(0,1fr)_minmax(420px,38%)]">
        <div className="flex min-h-0 flex-col">
          <ChatThread
            chat={chat}
            busy={studio.busy}
            error={studio.error}
            progress={studio.progress}
            steps={studio.steps}
            onDismissError={studio.dismissError}
            onQuickStart={(text) => void submit(text)}
            onBuildName={(candidate) => void buildName(candidate)}
            onNamingAction={(action, message) => void studio.send({ message, action })}
            onFocusBrand={(id) => { void studio.selectBrand(id); setCanvasOpen(true); }}
            onEditMessage={(messageId, content) =>
              void studio.send({ message: content, action: "auto", editMessageId: messageId, logoCount })
            }
          />
          <Composer
            value={draft}
            onChange={setDraft}
            onSend={() => void submit()}
            busy={studio.busy}
            onStop={studio.stop}
            steps={studio.steps}
            logoCount={logoCount}
            onLogoCount={setLogoCount}
            referenceImage={referenceImage}
            onReferenceImage={setReferenceImage}
          />
        </div>
        <div className="hidden min-h-0 xl:block">
          <BrandWorkspace {...workspaceProps} />
        </div>
      </div>

      {canvasOpen ? (
        <div className="fixed inset-0 z-40 xl:hidden">
          <button type="button" className="absolute inset-0 bg-black/70" onClick={() => setCanvasOpen(false)} aria-label="Close workspace" />
          <div className="absolute inset-y-0 right-0 flex w-full max-w-[520px] flex-col bg-canvas">
            <div className="flex shrink-0 items-center justify-between border-b border-white/[0.06] px-4 py-3">
              <p className="text-[12px] font-medium text-chalk">Workspace</p>
              <button type="button" className="text-fog" onClick={() => setCanvasOpen(false)} aria-label="Close">✕</button>
            </div>
            <div className="min-h-0 flex-1"><BrandWorkspace {...workspaceProps} /></div>
          </div>
        </div>
      ) : null}
    </main>
  );
}

function AuthGate({ onUnlock, error, mode }: {
  onUnlock: (token: string) => Promise<boolean>;
  error: string;
  mode: string;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex h-full items-center justify-center bg-canvas px-6">
      <form
        className="card w-full max-w-sm p-6"
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          void onUnlock(value).finally(() => setBusy(false));
        }}
      >
        <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-fog">Brand Forge</p>
        <h1 className="mt-2 text-[16px] font-medium text-chalk">Unlock the studio</h1>
        <p className="mt-2 text-[12px] text-fog">
          {mode === "locked"
            ? "This deployment is locked: no server token is configured and this request is not from localhost. Ask the operator to set BRANDING_AUTH_TOKEN, or open the studio on the local machine."
            : "This deployment requires a server token before it can make changes. Downloads and exports stay open."}
        </p>
        <input
          type="password"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="Server token"
          autoComplete="current-password"
          className="mt-4 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-[12px] text-chalk outline-none focus:border-white/30"
        />
        {error ? <p className="mt-2 text-[11px] text-red-300">{error}</p> : null}
        <button type="submit" disabled={busy || !value} className="btn btn-primary mt-4 w-full px-4 py-2 text-[12px] disabled:opacity-50">
          {busy ? "Unlocking…" : "Unlock"}
        </button>
      </form>
    </div>
  );
}

export default function ChatStudio() {
  const studio = useChatStudio();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  if (studio.booting) {
    return (
      <div className="flex h-full items-center justify-center bg-canvas">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-fog" />
      </div>
    );
  }

  if (studio.status?.auth?.required && !studio.status.auth.authenticated) {
    return <AuthGate onUnlock={studio.unlock} error={studio.unlockError} mode={studio.status?.auth?.mode ?? "locked"} />;
  }

  if (!studio.chat) {
    return (
      <div className="flex h-full items-center justify-center bg-canvas px-6">
        <div className="card max-w-sm p-6 text-center">
          <h1 className="text-[15px] font-medium text-chalk">Couldn't open your studio</h1>
          <p className="mt-2 text-[12px] text-fog">{studio.error || "Please try again."}</p>
          <button type="button" className="btn btn-primary mt-4 px-4 py-2 text-[12px]" onClick={() => void studio.newChat()}>New Chat</button>
        </div>
      </div>
    );
  }

  const sidebar = (
    <ChatSidebar
      summaries={studio.summaries}
      chat={studio.chat}
      status={studio.status}
      statusError={studio.statusError}
      onNew={() => { void studio.newChat(); setSidebarOpen(false); }}
      onOpen={(id) => { void studio.openChat(id); setSidebarOpen(false); }}
      onRename={(id, title) => void studio.renameChat(id, title)}
      onDelete={(id) => void studio.deleteChat(id)}
      onSaveInstructions={(value) => void studio.saveInstructions(value)}
      onClose={() => setSidebarOpen(false)}
      collapsed={sidebarCollapsed}
      onToggleCollapse={() => setSidebarCollapsed((value) => !value)}
    />
  );

  return (
    <div className="flex h-full overflow-hidden bg-canvas text-chalk">
      <aside className={`hidden shrink-0 border-r border-white/[0.08] transition-[width] duration-200 lg:block ${sidebarCollapsed ? "w-[64px]" : "w-[250px]"}`}>{sidebar}</aside>

      {sidebarOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button type="button" className="absolute inset-0 bg-black/70" onClick={() => setSidebarOpen(false)} aria-label="Close conversations" />
          <div className="absolute inset-y-0 left-0 w-[86%] max-w-[310px] border-r border-white/[0.08]">
            {cloneElement(sidebar, { collapsed: false })}
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 items-stretch lg:hidden">
        <button
          type="button"
          className="absolute left-3 top-3 z-10 rounded-lg border border-white/10 bg-canvas/80 px-2 py-1 text-[12px] text-fog"
          onClick={() => setSidebarOpen(true)}
          aria-label="Open conversations"
        >
          ☰
        </button>
      </div>

      <ChatWorkspace key={studio.chat.id} studio={studio} chat={studio.chat} />
    </div>
  );
}
