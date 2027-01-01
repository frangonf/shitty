// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  decodeFeedEvent,
  decodeFeedAgreement,
  negotiateFeed,
  FeedProtocolError,
} from "./index";

const header = { version: 1, session: "shell.2", epoch: "start-1" };
const feed = { version: 2, revision: 7, items: [], integration: "active" };
const snapshot = { ...header, type: "snapshot", feed };
const update = {
  ...header,
  type: "update",
  baseRevision: 3,
  feed: { ...feed, retained: [9, 4] },
};
const end = { ...header, type: "end", revision: 7, reason: "disconnected" };

describe("feed negotiation", () => {
  it("owns and freezes policy after decoding or negotiation", () => {
    const raw = { version: 1, features: ["copy"] };
    const decoded = decodeFeedAgreement(raw);
    raw.features.push("input");
    expect(decoded.features).toEqual(["copy"]);
    for (const result of [
      decoded,
      negotiateFeed({ versions: [1], features: ["copy"] }, ["copy"])!,
    ]) {
      expect(Object.isFrozen(result)).toBe(true);
      expect(Object.isFrozen(result.features)).toBe(true);
    }
  });
  it("intersects offers with local policy and requires input for editing", () => {
    const offer = {
      versions: [3, 1],
      features: ["share", "input", "reuse", "completions", "updates", "future"],
    };
    expect(
      negotiateFeed(offer, ["copy", "updates", "reuse", "completions"]),
    ).toEqual({ version: 1, features: ["updates"] });
    expect(negotiateFeed(offer, ["input", "reuse"])).toEqual({
      version: 1,
      features: ["input", "reuse"],
    });
    expect(negotiateFeed({ ...offer, versions: [2] }, ["input"])).toBeNull();
    expect(negotiateFeed(offer, [])).toEqual({ version: 1, features: [] });
  });
  it.each([
    { versions: [], features: [] },
    { versions: [1, 1], features: [] },
    { versions: [1], features: ["invoke\n"] },
    { versions: [1], features: ["copy", "copy"] },
  ])("rejects malformed offers", (offer) => {
    expect(() => negotiateFeed(offer, [])).toThrow(FeedProtocolError);
  });
});

describe("semantic events", () => {
  it.each([snapshot, update, end])("decodes $type", (event) =>
    expect(decodeFeedEvent(event)).toEqual(event),
  );
  it.each([
    { ...snapshot, session: "" },
    { ...snapshot, epoch: "a/b" },
    { ...snapshot, version: 2 },
    { ...snapshot, type: "execute" },
    { ...snapshot, feed: update.feed },
    { ...update, feed },
    { ...update, baseRevision: 7 },
    { ...update, feed: { ...feed, retained: [0, 1] } },
    { ...end, reason: "approved" },
    { ...end, revision: Number.MAX_SAFE_INTEGER + 1 },
    { ...end, command: "run" },
  ])("rejects ambiguous or unsupported events", (event) => {
    expect(() => decodeFeedEvent(event)).toThrow(FeedProtocolError);
  });
});

it("rejects malformed, oversized or overfull semantic payloads", () => {
  const shell = {
    kind: "shellOutput",
    id: 1,
    output: ["x"],
    outputTruncated: false,
  };
  for (const items of [
    [{}],
    [{ ...shell, output: ["x".repeat(1048577)] }],
    Array.from({ length: 201 }, (_, i) => ({ ...shell, id: i + 1 })),
  ]) {
    expect(() =>
      decodeFeedEvent({ ...snapshot, feed: { ...feed, items } }),
    ).toThrow(FeedProtocolError);
  }
});
