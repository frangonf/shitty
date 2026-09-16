export interface CommandBlock {
  id: number;
  command: string;
  output: string[];
  workingDirectory: string | null;
  exitStatus: number | null;
}

export function CommandBlocks({ blocks }: { blocks: CommandBlock[] }) {
  if (blocks.length === 0) return null;
  return (
    <section
      aria-label="Completed commands"
      className="terminal-font grid gap-3 p-2"
    >
      {blocks.map((block) => (
        <article
          key={block.id}
          className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950 shadow-sm"
        >
          <header className="grid gap-1 border-b border-zinc-800 bg-zinc-900/70 px-3 py-2">
            <div className="flex min-w-0 items-start gap-2">
              <code className="min-w-0 flex-1 text-sm break-words whitespace-pre-wrap text-zinc-100">
                {block.command || "(command unavailable)"}
              </code>
              <span
                className={`shrink-0 rounded px-1.5 py-0.5 text-xs ${
                  block.exitStatus === 0
                    ? "bg-emerald-950 text-emerald-300"
                    : block.exitStatus === null
                      ? "bg-zinc-800 text-zinc-300"
                      : "bg-red-950 text-red-300"
                }`}
              >
                {block.exitStatus === null
                  ? "exit unknown"
                  : `exit ${block.exitStatus}`}
              </span>
            </div>
            {block.workingDirectory && (
              <p className="truncate text-xs text-zinc-500">
                {block.workingDirectory}
              </p>
            )}
          </header>
          {block.output.length > 0 && (
            <div className="grid px-3 py-2 text-sm leading-relaxed text-zinc-300">
              {block.output.map((line, index) => (
                <div
                  // Logical lines are immutable but may repeat, so ordinal is the stable identity.
                  key={index}
                  className="min-w-0 break-words whitespace-pre-wrap"
                >
                  {line || "\u00a0"}
                </div>
              ))}
            </div>
          )}
        </article>
      ))}
    </section>
  );
}
