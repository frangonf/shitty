import {
  decodeFeedEvent,
  FeedProtocolError,
  type FeedEvent,
  type FeedAgreement,
} from "./events.js";
import { FeedReader, MAX_RECORDING_EVENTS } from "./replay.js";
import type { ShittyUiSnapshot } from "./semanticSnapshot.js";

export const MAX_RECORDING_LENGTH = 262144;

export interface RecordingStep {
  readonly event: FeedEvent;
  readonly snapshot: ShittyUiSnapshot;
}

/**
 * Read a complete, ordered local recording atomically. Each position holds
 * references to retained frozen items, so a seek needs no repeated decoding.
 * Use FeedReader directly for a live stream which may need to recover.
 */
export function parseRecording(
  text: string,
  agreement: FeedAgreement,
): readonly RecordingStep[] {
  if (text.length > MAX_RECORDING_LENGTH)
    throw new FeedProtocolError("Recording exceeds 262,144 characters.");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (cause) {
    throw new FeedProtocolError("Enter a JSON array of events.", { cause });
  }
  if (
    !Array.isArray(data) ||
    data.length < 1 ||
    data.length > MAX_RECORDING_EVENTS
  )
    throw new FeedProtocolError("Choose a recording with 1–512 events.");
  const steps: RecordingStep[] = [];
  let reader: FeedReader | undefined;
  for (const [index, value] of data.entries()) {
    try {
      if (!reader) {
        const first = decodeFeedEvent(value);
        if (first.type !== "snapshot")
          throw new FeedProtocolError("Begin with a snapshot.");
        reader = new FeedReader(first, agreement);
      }
      const result = reader.receive(value);
      if (result === "refresh")
        throw new FeedProtocolError(
          "History is missing. Supply a full snapshot.",
        );
      if (result === "ignored")
        throw new FeedProtocolError(
          "Expected an advancing revision before the session ends.",
        );
      steps.push(
        Object.freeze({ event: reader.lastEvent!, snapshot: reader.snapshot! }),
      );
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : "Invalid event";
      throw new FeedProtocolError("Event " + (index + 1) + " · " + reason, {
        cause,
      });
    }
  }
  return Object.freeze(steps);
}
