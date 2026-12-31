export interface GridDimensions {
  rows: number;
  cols: number;
  cellWidth: number;
  cellHeight: number;
}

/** Ghostty and the PTY share one integer device-pixel size per cell. */
export function deviceGrid(
  grid: GridDimensions,
  ratio: number,
): GridDimensions {
  return {
    ...grid,
    cellWidth: Math.max(1, Math.round(grid.cellWidth * ratio)),
    cellHeight: Math.max(1, Math.round(grid.cellHeight * ratio)),
  };
}

export type Authentication =
  | { type: "password"; password: string }
  | { type: "privateKey"; privateKey: string; passphrase: string | null }
  | { type: "savedKey"; keyId: string; passphrase: string | null };

export interface SavedKey {
  id: string;
  name: string;
  fingerprint: string;
}
export interface KeyListing {
  available: boolean;
  keys: SavedKey[];
}

export interface ConnectOptions extends GridDimensions {
  host: string;
  port: number;
  username: string;
  authentication: Authentication;
}

export const DEFAULT_GRID: GridDimensions = {
  rows: 24,
  cols: 80,
  cellWidth: 9,
  cellHeight: 20,
};
