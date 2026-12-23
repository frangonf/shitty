/** Legacy Shitty host bundle. Standalone readers use @shittyui/react. */
export * from "@shittyui/core";
export * from "@shittyui/react";
export { TerminalGrid } from "../terminal/LiveVtSurface";
export type { LiveVtModel } from "../terminal/liveVtModel";
export { default as readerStyles } from "./react/reader.css?inline";
export { TaskMarkers } from "@shittyui/xterm";
export { copyTextToClipboard } from "../terminal/clipboard";
