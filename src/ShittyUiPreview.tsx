import { useState } from "react";
import { ShittyUi } from "@shittyui/react";
import { copyTextToClipboard } from "./terminal/clipboard";
import { ReaderExperiments } from "./terminal/ReaderExperiments";
import { useResultPlugins } from "./terminal/readerPreferences";
import { decodeShittyUiSnapshot } from "@shittyui/core";
import example from "./shittyui/fixtures/commands.json?raw";

/** A read-only integration that needs no session, transport or native bridge. */
export function ShittyUiPreview({ onClose }: { onClose: () => void }) {
  const [sample] = useState(() => decodeShittyUiSnapshot(JSON.parse(example)));
  const plugins = useResultPlugins();
  const [withSizes] = useState(() =>
    decodeShittyUiSnapshot({
      ...sample,
      revision: sample.revision + 1,
      items: [
        ...sample.items,
        {
          id: 5,
          kind: "command",
          phase: "completed",
          command: "du -sk src docs tests",
          exitStatus: 0,
          cursorOffset: null,
          workingDirectory: null,
          commandTruncated: false,
          outputTruncated: false,
          output: ["320\tsrc", "240\tdocs", "80\ttests"],
        },
      ],
    }),
  );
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
      <ReaderExperiments />
      <div className="relative min-h-0 flex-1">
        <ShittyUi
          key={plugins ? "sizes" : "history"}
          snapshot={plugins ? withSizes : sample}
          resultPlugins={plugins}
          onCopy={copyTextToClipboard}
        />
      </div>
    </main>
  );
}
