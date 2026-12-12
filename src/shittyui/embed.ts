/** Private ESM entry for React hosts. Install the stylesheet in the reader's shadow root. */
export * from "@shittyui/core";
export * from "@shittyui/react";
export { TerminalGrid } from "../terminal/LiveVtSurface";
export type { LiveVtModel } from "../terminal/liveVtModel";
export { default as readerStyles } from "./react/reader.css?inline";
export { TaskMarkers } from "./xterm/TaskMarkers";
export { copyTextToClipboard } from "../terminal/clipboard";
