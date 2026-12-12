/**
 * Mirrors the ShittyUI semantic feed snapshot from
 * `src-tauri/src/blocks/mod.rs`. Rust owns the semantic model; React only
 * renders this projection and never parses terminal protocol bytes.
 */

export const UI_SNAPSHOT_VERSION = 2;

export class SemanticSnapshotDecodeError extends Error {}

export type IntegrationState = "pending" | "active" | "unavailable";

export type CommandPhase = "editing" | "running" | "completed";

export interface CommandItem {
  kind: "command";
  id: number;
  phase: CommandPhase;
  command: string;
  /** Unicode code-point offset; present only while editing. */
  cursorOffset: number | null;
  output: string[];
  workingDirectory: string | null;
  exitStatus: number | null;
  durationMs?: number;
  commandTruncated: boolean;
  outputTruncated: boolean;
}

export interface ShellOutputItem {
  kind: "shellOutput";
  id: number;
  output: string[];
  outputTruncated: boolean;
}

export type FeedItem = CommandItem | ShellOutputItem;

export interface ShittyUiSnapshot {
  version: number;
  revision: number;
  integration: IntegrationState;
  items: FeedItem[];
}

function counter(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

// Rust retains 200 immutable items and appends at most one live command.
// IDs reflect allocation order, which can differ from presentation order.
function validItems(items: unknown): items is FeedItem[] {
  if (!Array.isArray(items) || items.length > 201) return false;
  const seen = new Set<number>();
  for (const [index, raw] of items.entries()) {
    if (!raw || typeof raw !== "object") return false;
    const item = raw as Record<string, unknown>;
    if (
      !counter(item.id) ||
      item.id === 0 ||
      seen.has(item.id) ||
      typeof item.outputTruncated !== "boolean" ||
      !Array.isArray(item.output) ||
      item.output.length > 2000 ||
      !item.output.every((line) => typeof line === "string")
    )
      return false;
    seen.add(item.id);
    if (item.kind === "shellOutput") continue;
    if (
      item.kind !== "command" ||
      typeof item.command !== "string" ||
      item.command.length > 65536 ||
      typeof item.commandTruncated !== "boolean" ||
      (item.workingDirectory !== null &&
        typeof item.workingDirectory !== "string") ||
      (item.durationMs !== undefined && !counter(item.durationMs)) ||
      (item.exitStatus !== null && !Number.isSafeInteger(item.exitStatus))
    )
      return false;
    if (
      item.phase !== "completed" &&
      (index !== items.length - 1 ||
        (item.phase !== "editing" && item.phase !== "running"))
    )
      return false;
    if (
      item.cursorOffset !== null &&
      (item.phase !== "editing" ||
        !counter(item.cursorOffset) ||
        item.cursorOffset > Array.from(item.command).length)
    )
      return false;
  }
  return true;
}

export function decodeShittyUiSnapshot(value: unknown): ShittyUiSnapshot {
  if (typeof value !== "object" || value === null) {
    throw new SemanticSnapshotDecodeError(
      "semantic snapshot must be an object",
    );
  }
  const { version, revision, integration, items } = value as Record<
    string,
    unknown
  >;
  if (version !== UI_SNAPSHOT_VERSION) {
    throw new SemanticSnapshotDecodeError(
      "unsupported semantic snapshot version",
    );
  }
  if (
    !counter(revision) ||
    (integration !== "pending" &&
      integration !== "active" &&
      integration !== "unavailable") ||
    !validItems(items)
  ) {
    throw new SemanticSnapshotDecodeError("invalid semantic snapshot");
  }
  return { version, revision, integration, items };
}

export function historyCursor(snapshot: ShittyUiSnapshot | null) {
  const items = snapshot?.items;
  if (!items) return null;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.kind === "shellOutput" || item.phase === "completed")
      return item.id;
  }
  return null;
}

export function mergeSemanticUpdate(
  previous: ShittyUiSnapshot | null,
  value: unknown,
): ShittyUiSnapshot | null {
  const snapshot = decodeShittyUiSnapshot(value);
  const retained = (value as { retained?: unknown }).retained;
  if (previous && snapshot.revision < previous.revision) return null;
  if (retained === undefined) return snapshot;
  if (
    !previous ||
    !Array.isArray(retained) ||
    retained.length !== 2 ||
    retained[1] !== historyCursor(previous)
  )
    return null;
  const start = previous.items.findIndex((item) => item.id === retained[0]);
  const end = previous.items.findIndex((item) => item.id === retained[1]);
  if (start < 0 || end < start) return null;
  const history = previous.items.slice(start, end + 1);
  const added = new Set(snapshot.items.map((item) => item.id));
  if (
    history.length + added.size > 201 ||
    history.some((item) => added.has(item.id))
  )
    return null;
  return {
    version: snapshot.version,
    revision: snapshot.revision,
    integration: snapshot.integration,
    items: [...history, ...snapshot.items],
  };
}

export function isCommandItem(item: FeedItem): item is CommandItem {
  return item.kind === "command";
}

export function isShellOutputItem(item: FeedItem): item is ShellOutputItem {
  return item.kind === "shellOutput";
}

/** The active composer mirror, or an empty string while none exists. */
export function liveEditingItem(
  snapshot: ShittyUiSnapshot | null,
): CommandItem | null {
  if (!snapshot) return null;
  for (let index = snapshot.items.length - 1; index >= 0; index -= 1) {
    const item = snapshot.items[index];
    if (!item) continue;
    if (isCommandItem(item) && item.phase === "editing") return item;
  }
  return null;
}

export function liveEditingCommand(snapshot: ShittyUiSnapshot | null): string {
  return liveEditingItem(snapshot)?.command ?? "";
}

/**
 * True while a foreground command owns the terminal. The shell is no longer
 * editing its own buffer, so text input must be append-only: mirror-diff
 * backspaces assume the remote cursor trails locally typed text, which is
 * false for cursor-addressed primary-screen applications.
 */
export function runningCommandOwnsTerminal(
  snapshot: ShittyUiSnapshot | null,
): boolean {
  if (!snapshot) return false;
  return snapshot.items.some(
    (item) => isCommandItem(item) && item.phase === "running",
  );
}

const COMPLETION_TRUNCATION_LINE = "… completion list truncated …";

/** Keep a single remote output line from expanding into thousands of controls. */
export function completionOptions(lines: string[]) {
  const choices = new Set<string>();
  let truncated = false;
  for (const line of lines) {
    if (line === COMPLETION_TRUNCATION_LINE) {
      truncated = true;
      continue;
    }
    for (const choice of line.split(/\s{2,}/u)) {
      const label = choice.trim();
      if (!label || choices.has(label)) continue;
      if (choices.size === 256)
        return { choices: [...choices], truncated: true };
      if (!isReusableCommand(label)) {
        truncated = true;
        continue;
      }
      choices.add(label);
    }
  }
  return { choices: [...choices], truncated };
}

export function completionChoices(lines: string[]): string[] {
  return completionOptions(lines).choices;
}

export function isReusableCommand(command: string) {
  return (
    command.length > 0 && command.length <= 65536 && !/\p{Cc}/u.test(command)
  );
}

export interface CursorSplit {
  beforeCursor: string;
  afterCursor: string;
}

/** Split using Rust's Unicode code-point offset rather than UTF-16 indices. */
export function splitCommandAtCursor(
  command: string,
  cursorOffset: number | null,
): CursorSplit {
  const codePoints = Array.from(command);
  const offset = Math.min(
    Math.max(cursorOffset ?? codePoints.length, 0),
    codePoints.length,
  );
  return {
    beforeCursor: codePoints.slice(0, offset).join(""),
    afterCursor: codePoints.slice(offset).join(""),
  };
}

/** Copy command text exactly as the remote shell received it. */
export function formatCopyCommand(command: string): string {
  return command;
}

/**
 * Copy output as newline-terminated text. Blank lines and truncation markers
 * are preserved verbatim so copies stay deterministic.
 */
export function formatCopyOutput(output: string[]): string {
  return output.length === 0 ? "" : `${output.join("\n")}\n`;
}

/**
 * Copy the complete result: command line(s), then the output block.
 * With empty output this is the command followed by a single newline.
 */
export function formatCopyResult(command: string, output: string[]): string {
  return `${command}\n${formatCopyOutput(output)}`;
}

export interface CommandReusePlan {
  /**
   * True when the live zsh buffer already holds a draft that must be cleared
   * with kill-line before the reused command is pasted. Zsh keeps the killed
   * draft in its kill ring, so `Ctrl-Y` can restore it.
   */
  clearDraft: boolean;
  command: string;
}

export interface CompletionInsertionPlan {
  clearWord: boolean;
  text: string;
}

/** Plan a shell-native word replacement without submitting the command. */
export function planCompletionInsertion(
  editing: CommandItem | null,
  candidate: string,
): CompletionInsertionPlan | null {
  if (
    !editing ||
    editing.phase !== "editing" ||
    editing.cursorOffset === null ||
    !completionChoices(editing.output).includes(candidate)
  ) {
    return null;
  }

  const beforeCursor = Array.from(editing.command).slice(
    0,
    editing.cursorOffset,
  );
  let tokenStart = beforeCursor.length;
  while (tokenStart > 0 && !/\s/u.test(beforeCursor[tokenStart - 1] ?? "")) {
    tokenStart -= 1;
  }
  const token = beforeCursor.slice(tokenStart).join("");
  const slash = token.lastIndexOf("/");
  const directory = slash < 0 ? "" : token.slice(0, slash + 1);
  const label = candidate.replace(/[@*=>|]$/u, "");
  if (!isReusableCommand(label) || !isReusableCommand(directory + label))
    return null;
  const text = Array.from(`${directory}${label}`)
    .map((character) =>
      /^[\p{L}\p{N}._/+-]$/u.test(character) ? character : `\\${character}`,
    )
    .join("");
  return { clearWord: token !== "", text };
}

/** Plan a non-executing reuse only while the remote shell is editing. */
export function planCommandReuse(
  editing: CommandItem | null,
  command: string,
): CommandReusePlan | null {
  if (!editing || editing.phase !== "editing" || !isReusableCommand(command))
    return null;
  return { clearDraft: editing.command !== "", command };
}
