// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  FeedReader,
  parseRecording,
  FeedProtocolError,
  MAX_RECORDING_LENGTH,
  replayFeed,
  type FeedAgreement,
} from "./index";
import example from "../protocol/recording.json?raw";

const agreement: FeedAgreement = { version: 1, features: ["updates"] };
const events = JSON.parse(example) as unknown[];
const steps = parseRecording(example, agreement);
const first = steps[0]!.event;

describe("portable recording reader", () => {
  it("matches streamed playback at every seek and shares frozen results", () => {
    for (const [i, step] of steps.entries()) {
      const stream = replayFeed(events, agreement, i + 1);
      expect(step.snapshot).toEqual(stream.snapshot);
      expect(step.event).toEqual(stream.lastEvent);
      expect(step.snapshot.items[0]).toBe(steps[0]!.snapshot.items[0]);
    }
    expect(steps.at(-1)!.snapshot).toBe(steps.at(-2)!.snapshot);
    expect(Object.isFrozen(steps)).toBe(true);
  });

  it("keeps a private immutable view without freezing or retaining producer objects", () => {
    const shell = {
      kind: "shellOutput",
      id: 9,
      output: ["hello"],
      outputTruncated: false,
      extra: { text: "ignored" },
    };
    const source = {
      ...first,
      feed: { ...steps[0]!.snapshot, items: [shell] },
    };
    const reader = new FeedReader(first, agreement);
    reader.receive(source);
    const snapshot = reader.snapshot!;
    shell.output[0] = "changed";
    source.feed.items.length = 0;
    expect(snapshot.items[0]!.output).toEqual(["hello"]);
    expect(snapshot.items[0]).not.toHaveProperty("extra");
    expect(() => snapshot.items[0]!.output.push("changed")).toThrow();
    expect(() => snapshot.items.splice(0)).toThrow();
    expect(() => {
      snapshot.revision = 123;
    }).toThrow();
  });

  it.each([
    "",
    "{}",
    "[]",
    " ".repeat(MAX_RECORDING_LENGTH + 1),
    JSON.stringify(Array.from({ length: 513 }, () => null)),
  ])("rejects invalid or oversized input %#", (text) => {
    expect(() => parseRecording(text, agreement)).toThrow(FeedProtocolError);
  });
  it("identifies the failing position and rejects incomplete histories", () => {
    for (const bad of [
      events[2],
      first,
      { ...first, session: "wrong" },
      { ...first, epoch: "other" },
    ]) {
      expect(() =>
        parseRecording(JSON.stringify([first, bad]), agreement),
      ).toThrow("Event 2");
    }
    expect(() =>
      parseRecording(JSON.stringify([...events, first]), agreement),
    ).toThrow("Event 7");
    expect(() => parseRecording(example, { version: 1, features: [] })).toThrow(
      "Event 2",
    );
  });

  it("rejects resource overflow after merging valid individual payloads", () => {
    const items = Array.from({ length: 200 }, (_, i) => ({
      kind: "shellOutput",
      id: i + 1,
      output: ["line"],
      outputTruncated: false,
    }));
    const reader = new FeedReader(first, agreement);
    const feed = { ...steps[0]!.snapshot, items };
    reader.receive({ ...first, feed });
    const original = reader.snapshot;
    const update = {
      ...(events[1] as object),
      feed: {
        ...feed,
        revision: 1,
        retained: [1, 200],
        items: [{ ...items[0], id: 201 }],
      },
    };
    expect(() => reader.receive(update)).toThrow(FeedProtocolError);
    expect(reader.snapshot).toBe(original);
    expect(reader.lastEvent).toEqual({ ...first, feed });
  });
});

it("matches full history through 600 rolling evictions, live replacements and reverse IDs", () => {
  const reader = new FeedReader(first, agreement);
  const snapshot = steps[0]!.snapshot;
  const item = snapshot.items.at(-1)!;
  let frozen: typeof snapshot.items = [];
  for (let revision = 0; revision < 600; revision++) {
    const committed = {
      kind: "shellOutput" as const,
      id: 1000 - revision,
      output: ["line " + revision],
      outputTruncated: false,
    };
    const live = { ...item, id: 2000 + revision };
    const retained = frozen.slice(-19);
    frozen = [...retained, committed];
    const feed = { ...snapshot, revision, items: [committed, live] };
    const next =
      revision === 0
        ? { ...first, feed }
        : {
            ...first,
            type: "update",
            baseRevision: revision - 1,
            feed: { ...feed, retained: [retained[0]!.id, retained.at(-1)!.id] },
          };
    expect(reader.receive(next)).toBe("applied");
    expect(reader.snapshot).toEqual({ ...feed, items: [...frozen, live] });
    expect(reader.receive(next)).toBe("ignored");
  }
});
