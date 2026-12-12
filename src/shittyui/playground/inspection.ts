import {
  FeedReader,
  negotiateFeed,
  type FeedAgreement,
  type FeedEvent,
  type RecordingStep,
} from "@shittyui/core";

export function observer(clipboard: boolean): FeedAgreement {
  return negotiateFeed(
    { versions: [1], features: ["updates", "copy"] },
    clipboard ? ["updates", "copy"] : ["updates"],
  )!;
}

/** Drop one intermediate update, then use the recording as the authoritative source. */
export function inspect(
  steps: readonly RecordingStep[],
  agreement: FeedAgreement,
  position: number,
  gap: "none" | "dropped" | "recovered",
) {
  const { event, snapshot } = steps[position - 1]!;
  if (gap === "none")
    return {
      reader: {
        snapshot,
        needsSnapshot: false,
        end: event.type === "end" ? event : null,
      },
      event,
    };
  const reader = new FeedReader(event, agreement);
  const full: FeedEvent = {
    version: 1,
    type: "snapshot",
    session: event.session,
    epoch: event.epoch,
    feed: snapshot,
  };
  reader.receive({ ...full, feed: steps[position - 3]!.snapshot });
  reader.receive(event);
  if (gap === "dropped") return { reader, event };
  reader.receive(full);
  return { reader, event: full };
}
