// Dev-only independent host. Nothing here opens a connection or executes a shell.
import { createRoot } from "react-dom/client";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import "../project/project.css";
import "./example.css";
import { JobReader } from "@shittyui/react";
import { TaskMarkers } from "@shittyui/xterm";
import type { CommandItem } from "@shittyui/core";
import { copyTextToClipboard } from "../../terminal/clipboard";

const terminal = new Terminal({
  rows: 8,
  cols: 70,
  disableStdin: true,
  convertEol: true,
  fontSize: 13,
  theme: { background: "#0e1118" },
});
const markers = new TaskMarkers({ session: "example", epoch: "one" });
terminal.loadAddon(markers);
terminal.open(document.getElementById("terminal")!);
const root = createRoot(document.getElementById("examples")!);
const records: CommandItem[] = [];
const clear = document.querySelector<HTMLButtonElement>("#clear")!;

let selected: CommandItem;
function choose(item: CommandItem) {
  selected = item;
  const found = markers.reveal(item.id);
  root.render(
    <>
      <nav aria-label="Sample jobs">
        {records.map((job) => (
          <button
            key={job.id}
            aria-pressed={job === item}
            onClick={() => choose(job)}
          >
            <span data-failed={!!job.exitStatus}>
              {job.exitStatus ? "×" : "✓"}
            </span>{" "}
            {job.command}
          </button>
        ))}
      </nav>
      <div className="heading">
        <h2>
          {item.command} · Exit {item.exitStatus}
        </h2>
        <span role="status">
          {found ? "Located in terminal" : "Only saved output remains"}
        </span>
      </div>
      <JobReader
        key={item.id}
        output={{
          text: item.output.join("\n"),
          truncated: item.outputTruncated,
        }}
        copy={copyTextToClipboard}
      />
    </>,
  );
}

async function demonstrate() {
  for (const [command, lines, exitCode] of [
    ["pnpm lint", ["Checked 84 files", "No issues found"], 0],
    [
      "pnpm test",
      [
        "FAIL src/session.test.ts:83",
        "Expected a live reader",
        "Received a detached reader",
        "1 failed · 23 passed",
      ],
      1,
    ],
    [
      "pnpm build",
      ["Compiling…", "Writing assets…", "Built 12 modules", "Done"],
      0,
    ],
  ] as const) {
    const id = markers.start(command).items.at(-1)!.id;
    const stdout = lines.join("\n") + "\n";
    await new Promise<void>((resolve) =>
      terminal.write("$ " + command + "\n" + stdout + "\n", resolve),
    );
    const result = markers
      .finish(id, { stdout, stderr: "", signal: null, exitCode, durationMs: 0 })
      .items.at(-1)!;
    if (result.kind === "command") records.push(result);
  }
  choose(records[1]!);
  clear.disabled = false;
  clear.onclick = () => {
    terminal.clear();
    choose(selected);
    clear.disabled = true;
  };
}
void demonstrate();
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    root.unmount();
    terminal.dispose();
  });
