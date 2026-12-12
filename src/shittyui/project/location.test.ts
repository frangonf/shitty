// @vitest-environment node
import { expect, it } from "vitest";
import { jobFragment, readJobLocation } from "@shittyui/potty";

const id = "e6540e00-0f65-45d8-9d2a-0f0835cb124a";
it("reopens only a bounded retained line of an opaque job", () => {
  const ref = { id, line: 65536 };
  expect(readJobLocation(jobFragment(ref))).toEqual(ref);
  for (const line of [
    "0",
    "-1",
    "1.5",
    "65537",
    "4?send=ls",
    "5/controller",
    "01",
    "NaN",
  ]) {
    expect(readJobLocation("#job/" + id + "/" + line)).toBeNull();
  }
  expect(readJobLocation("#session/" + id + "/1")).toBeNull();
  expect(() => jobFragment({ id: "untrusted#token", line: 1 })).toThrow();
});
