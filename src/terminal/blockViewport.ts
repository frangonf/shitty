import { ROW_PROMPT, ROW_PROMPT_CONTINUATION } from "./snapshot";

export interface BlockViewportSnapshot {
  rows: number;
  altScreen: boolean;
  rowFlags(row: number): number;
}

export function completedRowsToHide(
  snapshot: BlockViewportSnapshot,
  hasCompletedBlocks: boolean,
): number {
  if (!hasCompletedBlocks || snapshot.altScreen) return 0;

  for (let row = snapshot.rows - 1; row >= 0; row -= 1) {
    if ((snapshot.rowFlags(row) & ROW_PROMPT) !== 0) return row;
  }
  for (let row = 0; row < snapshot.rows; row += 1) {
    if ((snapshot.rowFlags(row) & ROW_PROMPT_CONTINUATION) !== 0) return row;
  }
  return 0;
}
