/** Preserve the first visible logical row across orientation and font changes. */
export interface PageMark {
  line: number;
  fraction: number;
}

function columns(element: HTMLElement, line: Element) {
  const box = line.getBoundingClientRect();
  const viewport = element.getBoundingClientRect();
  const width = viewport.width || element.clientWidth;
  return {
    first: Math.round((box.left - viewport.left + element.scrollLeft) / width),
    count: Math.max(1, Math.round(box.width / width)),
  };
}

export function readPageMark(element: HTMLElement, index: number): PageMark {
  const left = element.getBoundingClientRect().left;
  let low = 0,
    high = element.children.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (element.children[mid]!.getBoundingClientRect().right <= left + 0.5)
      low = mid + 1;
    else high = mid;
  }
  const line = element.children[low];
  if (!line || !element.clientWidth) return { line: 0, fraction: 0 };
  const { first, count } = columns(element, line);
  return { line: low, fraction: Math.max(0, index - first) / count };
}

export function showPage(element: HTMLElement, target: PageMark | number) {
  // clientWidth is integral. Accumulated rounding can skip columns in a
  // fractional-width split view after hundreds of page turns.
  const width = element.getBoundingClientRect().width || element.clientWidth;
  const height = element.clientHeight;
  const count = width
    ? Math.max(1, Math.round(element.scrollWidth / width))
    : 1;
  let index = 0;
  if (typeof target === "number") index = target;
  else if (width) {
    const line = element.children[target.line];
    if (line) {
      const extent = columns(element, line);
      // Floating point can put (15 / 22) * 22 just below 15.
      index = extent.first + Math.floor(extent.count * target.fraction + 1e-6);
    }
  }
  index = Math.max(0, Math.min(index, count - 1));
  element.scrollLeft = index * width;
  return { index, count, width, height };
}
