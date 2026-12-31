export type Grid = { cols: number; rows: number }
export type TerminalResize = Grid & {
  type: 'resize'
  cellWidth?: number
  cellHeight?: number
  foreground?: string
  background?: string
  visible?: boolean
}
export type ShellProfile =
  { mode: 'clean' } | { mode: 'user'; executable?: string }
export type TerminalInput =
  | {
      type: 'key'
      code: string
      action: 'press' | 'repeat' | 'release'
      mods: number
      text?: string
    }
  | {
      type: 'mouse'
      action: 'press' | 'release' | 'motion'
      button: 'left' | 'middle' | 'right' | 'none' | 'up' | 'down'
      x: number
      y: number
      /** Optional zero-based device pixels relative to the same grid origin. */
      pixelX?: number
      pixelY?: number
      mods: number
    }
  | { type: 'input' | 'paste'; text: string }
  | { type: 'scroll'; delta: number }
  | { type: 'focus'; focused: boolean }
  | TerminalResize
export type Request =
  | TerminalInput
  | { type: 'hello'; version: number; vault: string; runId: string }
  | ({
      type: 'spawn'
      profile?: ShellProfile
      name?: string
      argv?: string[]
      capture?: true
      receiptId?: string
      folder?: string
      scrollback?: number
    } & Grid)
  | { type: 'attach' | 'observe' | 'transcript'; sessionId: string }
  | { type: 'rename'; name: string }
  | { type: 'setSessionLimit'; limit: number }
  | { type: 'list' | 'detach' | 'kill' | 'shutdown' }
export type RequestFields = {
  [T in Request['type']]: readonly FieldOf<Request, T>[]
}
type FieldOf<R, T> = R extends { type: infer U }
  ? T extends U
    ? keyof R
    : never
  : never
export type Transcript = { text: string; truncated: boolean }
export type Cell = {
  row: number
  col: number
  width: 0 | 1 | 2
  text: string
  foreground?: string
  background?: string
} & Partial<
  Record<
    | 'bold'
    | 'italic'
    | 'underline'
    | 'strikethrough'
    | 'inverse'
    | 'invisible'
    | 'faint',
    boolean
  >
>
export type CommandStatus = {
  ordinal: number
  outcome: 'running' | 'interrupted' | 'succeeded' | 'failed' | 'unknown'
  startedAt: number
  endedAt: number | null
  exitCode: number | null
}
export type ImageTile = { readonly key: number; readonly rgba: string }
export type ImageAsset = {
  id: number
  width: number
  height: number
  tiles: ImageTile[]
}
export type ImagePlacement = {
  id: number
  sx: number
  sy: number
  sw: number
  sh: number
  x: number
  y: number
  width: number
  height: number
  z: number
}
export type Graphics = {
  tileSize: 128
  images: ImageAsset[]
  placements: ImagePlacement[]
}
export type Snapshot = Grid & {
  graphics?: Graphics
  cursorVisible: boolean
  cursorRow: number
  cursorCol: number
  isAltScreen: boolean
  mouseTracking?: boolean
  commands?: CommandStatus[]
  cells: Cell[]
  visibleLines: { row: number; text: string }[]
}
