export interface GridDimensions {
  rows: number;
  cols: number;
  cellWidth: number;
  cellHeight: number;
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
