import { FeedReader } from "./replay.js";
import { FEED_PROTOCOL, type FeedIdentity } from "./events.js";
import { UI_SNAPSHOT_VERSION, type CommandItem } from "./semanticSnapshot.js";

export type TaskResult =
  | {
      stdout: string;
      stderr: string;
      durationMs: number;
      exitCode: number | null;
      signal: number | null;
      outputTruncated?: boolean;
    }
  | { error: string };

const MAX_STREAM_UNITS = 65_536;
const MAX_LINES = 400;
const MAX_TASKS = 32;

function lines(value: string) {
  if (!value) return [];
  let start = Math.max(0, value.length - MAX_STREAM_UNITS);
  if (start && /[\uDC00-\uDFFF]/u.test(value[start]!)) start++;
  const rows = value.slice(start).split(/\r?\n/u);
  if (rows.at(-1) === "") rows.pop();
  return rows;
}

/** One host-owned job at a time. Never interpret a PTY screen as a transcript. */
export class TaskFeed {
  readonly #identity: FeedIdentity;
  readonly #reader: FeedReader;
  #active: CommandItem | null = null;
  #next = 0;
  constructor(identity: FeedIdentity) {
    this.#identity = { ...identity };
    this.#reader = new FeedReader(identity, {
      version: FEED_PROTOCOL,
      features: ["updates"],
    });
  }
  start(command: string, workingDirectory: string | null = null) {
    if (this.#active) throw new Error("A task is already running");
    if (!command.trim() || command.length > 16384 || command.includes("\0"))
      throw new Error("Invalid task command");
    const item: CommandItem = {
      id: ++this.#next,
      kind: "command",
      phase: "running",
      command,
      commandTruncated: false,
      workingDirectory,
      cursorOffset: null,
      output: [],
      outputTruncated: false,
      exitStatus: null,
    };
    const view = this.#publish(item);
    this.#active = item;
    return view;
  }
  finish(id: number, result: TaskResult) {
    if (!this.#active || this.#active.id !== id)
      throw new Error("Unexpected task result");
    const item = { ...this.#active, phase: "completed" as const };
    let text: string[];
    if ("error" in result) {
      text = lines(result.error);
      item.outputTruncated = result.error.length > MAX_STREAM_UNITS;
    } else {
      item.exitStatus = result.signal === null ? result.exitCode : null;
      item.durationMs = result.durationMs;
      text = lines(result.stdout);
      if (result.stderr) text = text.concat("stderr", lines(result.stderr));
      item.outputTruncated =
        result.outputTruncated === true ||
        result.stdout.length > MAX_STREAM_UNITS ||
        result.stderr.length > MAX_STREAM_UNITS;
      if (result.signal !== null)
        text.push("Stopped by signal " + result.signal);
    }
    // Reserve room for 32 jobs inside the shared line and output budgets.
    item.outputTruncated ||= text.length > MAX_LINES;
    item.output = text.slice(-MAX_LINES);
    const view = this.#publish(item);
    this.#active = null;
    return view;
  }
  #publish(item: CommandItem) {
    const previous = this.#reader.snapshot;
    const frozen =
      previous?.items
        .filter((entry) => entry.id !== item.id)
        .slice(1 - MAX_TASKS) ?? [];
    const revision = (previous?.revision ?? 0) + 1;
    const feed = {
      version: UI_SNAPSHOT_VERSION,
      revision,
      integration: "active",
      items: [item],
    };
    const header = { ...this.#identity, version: FEED_PROTOCOL };
    const delivery = this.#reader.receive(
      frozen.length
        ? {
            ...header,
            type: "update",
            baseRevision: revision - 1,
            feed: { ...feed, retained: [frozen[0]!.id, frozen.at(-1)!.id] },
          }
        : { ...header, type: "snapshot", feed },
    );
    if (delivery !== "applied")
      throw new Error("Could not reconcile task history");
    return this.#reader.snapshot!;
  }
}
