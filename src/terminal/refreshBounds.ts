export type RefreshBounds = Pick<DOMRect, "left" | "top" | "right" | "bottom">;

export function clipRefreshBounds(
  area: RefreshBounds,
  clip: RefreshBounds,
): RefreshBounds {
  return {
    left: Math.max(area.left, clip.left),
    top: Math.max(area.top, clip.top),
    right: Math.min(area.right, clip.right),
    bottom: Math.min(area.bottom, clip.bottom),
  };
}
