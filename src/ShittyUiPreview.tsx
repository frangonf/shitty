import { useState } from "react";
import { DEFAULT_GRID } from "./connection";
import { ConversationFeed } from "./terminal/ConversationFeed";
import { copyTextToClipboard } from "./terminal/clipboard";
import { RendererMetrics } from "./terminal/renderMetrics";
import { decodeShittyUiSnapshot } from "./terminal/semanticSnapshot";
import example from "./terminal/fixtures/commands.json?raw";

const sample = decodeShittyUiSnapshot(JSON.parse(example));

/** A read-only integration that needs no session, transport or native bridge. */
export function ShittyUiPreview({
  onClose,
  eInk,
}: {
  onClose: () => void;
  eInk: boolean;
}) {
  const [metrics] = useState(() => new RendererMetrics());
  return (
    <main className="fixed inset-0 flex flex-col bg-zinc-950 text-zinc-100">
      <header className="flex items-center justify-between gap-3 border-b border-zinc-800 px-3 py-2">
        <div>
          <h1 className="font-semibold">ShittyUI preview</h1>
          <p className="text-xs text-zinc-400">Sample history · Read only</p>
        </div>
        <button
          type="button"
          className="min-h-11 rounded border border-zinc-700 px-3 text-sm"
          onClick={onClose}
        >
          Close preview
        </button>
      </header>
      <div className="relative min-h-0 flex-1">
        <ConversationFeed
          snapshot={sample}
          eInk={eInk}
          rendererMetrics={metrics}
          liveVtFrame={null}
          cellWidth={DEFAULT_GRID.cellWidth}
          cellHeight={DEFAULT_GRID.cellHeight}
          onCopy={copyTextToClipboard}
        />
      </div>
    </main>
  );
}
