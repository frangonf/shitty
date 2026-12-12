import type { ShittyUiSnapshot } from "./semanticSnapshot.js";

/**
 * The host supplies the latest validated feed and terminal modes for the same
 * attachment. Only one live editing tail can authorize a shell composer.
 * Both other presentations use a complete, coordinate-preserving screen.
 */
export function liveSurface(
  feed: ShittyUiSnapshot | null,
  modes: { altScreen: boolean; mouseTracking?: boolean } | null,
): "prompt" | "running-grid" | "grid" {
  if (
    modes?.altScreen ||
    modes?.mouseTracking ||
    feed?.integration !== "active"
  )
    return "grid";
  const tail = feed.items.at(-1);
  if (tail?.kind !== "command" || tail.phase === "completed") return "grid";
  // Embedders may construct snapshots directly instead of using the decoder.
  if (
    feed.items.some(
      (item, index) =>
        index < feed.items.length - 1 &&
        item.kind === "command" &&
        item.phase !== "completed",
    )
  )
    return "grid";
  return tail.phase === "editing" ? "prompt" : "running-grid";
}
