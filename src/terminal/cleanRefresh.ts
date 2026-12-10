import type { CommandItem, ShittyUiSnapshot } from "./semanticSnapshot";
import { ROW_DIRTY, type Snapshot } from "./snapshot";

export type RefreshFrame = Pick<
  Snapshot,
  "altScreen" | "atBottom" | "cols" | "rows" | "fullDamage" | "rowFlags"
>;

export class CleanRefreshPolicy {
  private previousFrame: RefreshFrame | null = null;
  private previousUi: ShittyUiSnapshot | null = null;
  private completedId: number | null = null;
  private runningId: number | null = null;
  private editingId: number | null = null;
  private alternateId: number | null = null;
  private damagedId: number | null = null;
  private pendingId: number | null = null;
  private refreshedId: number | null = null;

  observe(frame: RefreshFrame | null, ui: ShittyUiSnapshot | null): boolean {
    if (ui && ui !== this.previousUi) this.observeCommands(ui);
    if (!frame) return false;
    const previous = this.previousFrame;
    const newFrame = frame !== previous;
    this.previousFrame = frame;

    if (frame.altScreen) {
      // Frame and command snapshots arrive independently. Remember the editing
      // ID as well in case the running phase is coalesced into the completion.
      this.alternateId ??= this.pendingId ?? this.runningId ?? this.editingId;
      return false;
    }
    if (previous?.altScreen) {
      const id = this.alternateId ?? this.pendingId;
      this.alternateId = null;
      return this.request(id);
    }

    const id = this.pendingId ?? this.runningId ?? this.editingId;
    if (newFrame && previous && id !== null) {
      if (
        sameLiveGrid(previous, frame) &&
        redrewRows(frame, Math.ceil(frame.rows / 2))
      ) {
        this.damagedId = id;
      } else if (this.damagedId === this.editingId && this.editingId !== null) {
        this.damagedId = null;
      }
    }
    const finished = this.pendingId;
    if (finished === null) return false;
    if (finished === this.damagedId && frame.atBottom)
      return this.request(finished);
    // A completion can precede the frame that contains the command's output.
    if (newFrame) this.pendingId = null;
    return false;
  }

  private observeCommands(ui: ShittyUiSnapshot): void {
    const items = ui.integration === "active" ? ui.items : [];
    let active: CommandItem | undefined;
    let completed: CommandItem | undefined;
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index];
      if (item?.kind !== "command") continue;
      if (item.phase !== "completed") active ??= item;
      else if (item.exitStatus !== null) completed ??= item;
      if (active && completed) break;
    }
    this.runningId = active?.phase === "running" ? active.id : null;
    this.editingId = active?.phase === "editing" ? active.id : null;

    if (
      completed &&
      (this.completedId === null || completed.id > this.completedId)
    ) {
      if (
        this.previousUi &&
        (this.refreshedId === null || completed.id > this.refreshedId)
      ) {
        this.pendingId = completed.id;
      }
      this.completedId = completed.id;
    }
    if (
      this.runningId !== null &&
      this.pendingId !== null &&
      this.runningId > this.pendingId
    ) {
      this.pendingId = null;
    }
    this.previousUi = ui;
  }

  private request(id: number | null): boolean {
    if (id === null) return true;
    if (this.pendingId === id) this.pendingId = null;
    if (this.refreshedId !== null && id <= this.refreshedId) return false;
    this.refreshedId = id;
    return true;
  }
}

export function sameLiveGrid(
  previous: RefreshFrame,
  frame: RefreshFrame,
): boolean {
  return (
    previous.atBottom &&
    frame.atBottom &&
    frame.cols === previous.cols &&
    frame.rows === previous.rows
  );
}

export function redrewRows(frame: RefreshFrame, threshold: number): boolean {
  if (frame.fullDamage) return true;
  let dirty = 0;
  for (let row = 0; row < frame.rows; row += 1) {
    if ((frame.rowFlags(row) & ROW_DIRTY) === 0) continue;
    dirty += 1;
    if (dirty >= threshold) return true;
  }
  return false;
}
