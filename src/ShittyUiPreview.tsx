import { useState } from "react";
import { ShittyUi } from "./shittyui/react";
import { copyTextToClipboard } from "./terminal/clipboard";
import { decodeShittyUiSnapshot } from "./shittyui/core";
import example from "./shittyui/fixtures/commands.json?raw";

/** A read-only integration that needs no session, transport or native bridge. */
export function ShittyUiPreview({ onClose }: { onClose: () => void }) {
  const [sample] = useState(() => decodeShittyUiSnapshot(JSON.parse(example)));
  return (
    <main className="fixed inset-0 flex flex-col bg-zinc-950 text-zinc-100">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 px-3 py-2">
        <div>
          <h1 className="font-semibold">ShittyUI preview</h1>
          <p className="text-xs text-zinc-400">Sample history · Read only</p>
        </div>
        <a
          href="/playground.html"
          className="ml-auto inline-flex min-h-11 items-center px-1 text-sm text-amber-400"
        >
          Playground ↗
        </a>
        <button
          type="button"
          className="min-h-11 rounded border border-zinc-700 px-3 text-sm"
          onClick={onClose}
        >
          Close preview
        </button>
      </header>
      <div className="relative min-h-0 flex-1">
        <ShittyUi snapshot={sample} onCopy={copyTextToClipboard} />
      </div>
    </main>
  );
}
