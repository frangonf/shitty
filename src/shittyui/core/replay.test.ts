// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  decodeFeedEvent,
  FeedProtocolError,
  FeedHistory,
  FeedReader,
  replayFeed,
  type FeedAgreement,
} from "./index";
import example from "../protocol/recording.json?raw";
import fixture from "../fixtures/commands.json?raw";

const events = JSON.parse(example) as unknown[];
const first = decodeFeedEvent(events[0]);
const update = decodeFeedEvent(events[1]);
if (first.type !== "snapshot" || update.type !== "update")
  throw new Error("Invalid recording");
const agreement: FeedAgreement = { version: 1, features: ["updates"] };

describe("headless reader", () => {
  it("validates attachment and agreement before accepting an event", () => {
    expect(() => new FeedReader({ ...first, epoch: "" }, agreement)).toThrow(
      FeedProtocolError,
    );
    expect(
      () => new FeedReader({ ...first, session: "wrong/id" }, agreement),
    ).toThrow(FeedProtocolError);
    expect(
      () => new FeedReader(first, { version: 1, features: ["completions"] }),
    ).toThrow(FeedProtocolError);
  });
  it("requires an integrated live tail for input and an editing prompt for reuse", () => {
    const reader = new FeedReader(first, {
      version: 1,
      features: ["input", "reuse", "completions", "share"],
    });
    const feed = first.feed;
    reader.receive({ ...first, feed: { ...feed, integration: "unavailable" } });
    expect(reader.canOffer("input")).toBe(false);
    expect(reader.canOffer("reuse")).toBe(false);
    expect(reader.canOffer("share")).toBe(true);
    reader.receive({
      ...first,
      feed: { ...feed, revision: 1, items: feed.items.slice(0, -1) },
    });
    expect(reader.canOffer("input")).toBe(false);
    reader.receive({ ...first, feed: { ...feed, revision: 2 } });
    expect(reader.canOffer("input")).toBe(true);
    expect(reader.canOffer("reuse")).toBe(true);
    expect(reader.canOffer("copy")).toBe(false);
  });
  it("replays the Rust fixture and seeks without side effects", () => {
    const reader = replayFeed(events, agreement);
    expect(reader.snapshot).toEqual(JSON.parse(fixture));
    expect(reader.end?.reason).toBe("exited");
    expect(reader.receive(first)).toBe("ignored");
    expect(
      reader.receive({ ...first, feed: { ...first.feed, revision: 7 } }),
    ).toBe("ignored");
    expect(
      replayFeed(events, agreement, 2).snapshot?.items.at(-1),
    ).toMatchObject({ phase: "running", exitStatus: null });
    expect(
      replayFeed(events, agreement, 3).snapshot?.items.at(-1),
    ).toMatchObject({ phase: "completed", exitStatus: 1 });
    expect(reader.snapshot?.revision).toBe(4);
  });
  it("refuses a missing base even when both retained IDs would match", () => {
    const reader = replayFeed(events, agreement, 1);
    const before = reader.snapshot;
    expect(reader.receive(events[2])).toBe("refresh");
    expect(reader.receive(update)).toBe("refresh");
    expect(reader.needsSnapshot).toBe(true);
    expect(reader.snapshot).toBe(before);
    expect(
      reader.receive({
        ...first,
        feed: replayFeed(events, agreement, 3).snapshot,
      }),
    ).toBe("applied");
    expect(reader.needsSnapshot).toBe(false);
    expect(reader.receive(events[3])).toBe("applied");
    expect(reader.receive(first)).toBe("ignored");
    expect(reader.receive(events[3])).toBe("ignored");
  });
  it("rejects foreign, unauthorized and malformed data without mutation", () => {
    const reader = new FeedReader(first, { version: 1, features: [] });
    reader.receive(first);
    const original = reader.snapshot;
    for (const event of [
      { ...first, session: "other" },
      { ...first, epoch: "other" },
      update,
      {},
    ]) {
      expect(() => reader.receive(event)).toThrow(FeedProtocolError);
      expect(reader.snapshot).toBe(original);
    }
  });
  it("accepts coalesced updates and requests a snapshot on a bad range", () => {
    const reader = new FeedReader(first, agreement);
    expect(reader.receive(update)).toBe("refresh");
    reader.receive(first);
    expect(
      reader.receive({ ...update, feed: { ...update.feed, revision: 5 } }),
    ).toBe("applied");
    expect(
      reader.receive({
        ...update,
        baseRevision: 5,
        feed: { ...update.feed, revision: 6, retained: [9, 1] },
      }),
    ).toBe("refresh");
    expect(reader.receive(first)).toBe("ignored");
    expect(reader.needsSnapshot).toBe(true);
  });
  it("requires the final revision and keeps disconnected commands unfinished", () => {
    const reader = replayFeed(events, agreement, 2);
    expect(reader.receive(events.at(-1))).toBe("refresh");
    expect(reader.receive({ ...first, feed: reader.snapshot })).toBe("applied");
    expect(
      reader.receive({
        version: 1,
        session: first.session,
        epoch: first.epoch,
        type: "end",
        revision: 1,
        reason: "disconnected",
      }),
    ).toBe("ended");
    expect(reader.snapshot?.items.at(-1)).toMatchObject({
      phase: "running",
      exitStatus: null,
    });
  });
  it("bounds replay and requires an initial snapshot", () => {
    for (const invalid of [[], [update], Array(513).fill(first)])
      expect(() => replayFeed(invalid, agreement)).toThrow(FeedProtocolError);
    expect(() => replayFeed(events, agreement, 1.5)).toThrow(FeedProtocolError);
  });
  it("clears native pull cursors and protects the last good revision during recovery", () => {
    const history = new FeedHistory(first.feed);
    expect(history.cursor).toBe(1);
    expect(history.apply(update.feed)?.revision).toBe(1);
    history.invalidate();
    expect(history.cursor).toBeNull();
    expect(history.apply(update.feed)).toBeNull();
    expect(history.apply(first.feed)).toBeNull();
    expect(history.snapshot?.revision).toBe(1);
    expect(history.apply(history.snapshot)?.revision).toBe(1);
    expect(history.cursor).toBe(1);
  });
});
