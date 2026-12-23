// @vitest-environment node
import { expect, it } from "vitest";
import { jobLines, matchingLines } from "./jobOutput";

it("keeps retained line numbers and whitespace while filtering", () => {
  const lines = jobLines({
    text: "\n✓\tOK\n\n  fail\nFAIL\n",
    truncated: true,
  });
  expect(lines).toEqual(["", "✓\tOK", "", "  fail", "FAIL"]);
  expect(matchingLines(lines, "FaIl")).toEqual([3, 4]);
  expect(jobLines({ text: "", truncated: false })).toEqual([]);
  expect(matchingLines(lines, "")).toEqual([0, 1, 2, 3, 4]);
});
