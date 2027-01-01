import { expect, it, vi } from "vitest";
import { readPageMark, showPage } from "./pageLayout";

it("uses the actual column width across a long fractional-width viewport", () => {
  const pane = document.createElement("div");
  Object.defineProperties(pane, {
    clientWidth: { value: 300 },
    scrollWidth: { value: 300250 },
  });
  vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 300.25, 200),
  );
  expect(showPage(pane, 999).count).toBe(1000);
  expect(pane.scrollLeft).toBe(300.25 * 999);
});

it("preserves a position inside a long logical row when its page count changes", () => {
  const pane = document.createElement("div");
  let pages = 4;
  Object.defineProperties(pane, {
    clientWidth: { value: 300 },
    scrollWidth: { get: () => 300 * (pages + 2) },
  });
  vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(
    new DOMRect(12, 0, 300, 480),
  );
  for (const i of [0, 1, 2]) {
    const row = document.createElement("div");
    pane.append(row);
    vi.spyOn(row, "getBoundingClientRect").mockImplementation(
      () =>
        new DOMRect(
          12 + 300 * (i === 2 ? pages + 1 : i) - pane.scrollLeft,
          0,
          300 * (i === 1 ? pages : 1),
          400,
        ),
    );
  }
  expect(showPage(pane, 3)).toMatchObject({ index: 3, count: 6 });
  const mark = readPageMark(pane, 3);
  expect(mark).toEqual({ line: 1, fraction: 0.5 });
  pages = 8;
  expect(showPage(pane, mark)).toMatchObject({ index: 5, count: 10 });
  expect(pane.scrollLeft).toBe(1500);
  expect(showPage(pane, 99).index).toBe(9);
  expect(readPageMark(pane, 9).line).toBe(2);
  expect(showPage(pane, -1).index).toBe(0);
});

it("stays on every page of a long logical row when the layout runs again", () => {
  const pane = document.createElement("div");
  const pages = 49;
  Object.defineProperties(pane, {
    clientWidth: { value: 300 },
    scrollWidth: { value: 300 * pages },
  });
  vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 300, 480),
  );
  const row = document.createElement("div");
  pane.append(row);
  vi.spyOn(row, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(-pane.scrollLeft, 0, 300 * pages, 480),
  );
  for (let page = 0; page < pages; page++) {
    showPage(pane, page);
    expect(showPage(pane, readPageMark(pane, page)).index).toBe(page);
  }
});
