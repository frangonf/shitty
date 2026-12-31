import {
  checkFeedLimits,
  decodeFeedAgreement,
  decodeFeedIdentity,
  decodeFeedEvent,
  FeedProtocolError,
  type FeedIdentity,
  type FeedAgreement,
  type FeedAction,
  type FeedEvent,
} from "./events.js";
import {
  historyCursor,
  mergeSemanticUpdate,
  type ShittyUiSnapshot,
} from "./semanticSnapshot.js";

/** Native and embedded readers share the same frozen-history cursor and full refresh rule. */
export class FeedHistory {
  #snapshot: ShittyUiSnapshot | null;
  #refresh = false;
  constructor(initial: ShittyUiSnapshot | null = null) {
    this.#snapshot = initial;
  }
  get snapshot() {
    return this.#snapshot;
  }
  get cursor() {
    return this.#refresh ? null : historyCursor(this.#snapshot);
  }
  get needsRefresh() {
    return this.#refresh;
  }
  invalidate() {
    this.#refresh = true;
  }
  apply(value: unknown, validate?: (feed: ShittyUiSnapshot) => void) {
    const next = mergeSemanticUpdate(
      this.#refresh ? null : this.#snapshot,
      value,
    );
    if (!next || (this.#snapshot && next.revision < this.#snapshot.revision)) {
      this.invalidate();
      return null;
    }
    validate?.(next);
    this.#snapshot = next;
    this.#refresh = false;
    return next;
  }
}

export type Delivery = "applied" | "ignored" | "refresh" | "ended";
export const MAX_RECORDING_EVENTS = 512;

/** One instance per attachment. Accepted events and snapshots are immutable and owned by the reader. */
export class FeedReader {
  readonly #history = new FeedHistory();
  readonly #identity: FeedIdentity;
  readonly #agreement: FeedAgreement;
  #event: FeedEvent | null = null;
  constructor(identity: FeedIdentity, agreement: FeedAgreement) {
    this.#identity = decodeFeedIdentity(identity);
    this.#agreement = decodeFeedAgreement(agreement);
  }
  get snapshot() {
    return this.#history.snapshot;
  }
  get lastEvent() {
    return this.#event;
  }
  get end() {
    return this.#event?.type === "end" ? this.#event : null;
  }
  get needsSnapshot() {
    return !this.snapshot || this.#history.needsRefresh;
  }

  /** Recheck at dispatch time. The host still owns authorization and terminal mode. */
  canOffer(action: FeedAction): boolean {
    const snapshot = this.snapshot;
    if (
      !snapshot ||
      this.needsSnapshot ||
      this.end ||
      !this.#agreement.features.includes(action)
    )
      return false;
    if (action === "copy" || action === "share") return true;
    const live = snapshot.items.at(-1);
    if (snapshot.integration !== "active" || live?.kind !== "command")
      return false;
    if (action === "input")
      return live.phase === "running" || live.phase === "editing";
    return (
      (action === "reuse" || action === "completions") &&
      live.phase === "editing"
    );
  }

  receive(value: unknown): Delivery {
    const event = decodeFeedEvent(value);
    if (
      event.session !== this.#identity.session ||
      event.epoch !== this.#identity.epoch
    )
      throw new FeedProtocolError("Event belongs to a different attachment");
    if (
      event.type === "update" &&
      !this.#agreement.features.includes("updates")
    )
      throw new FeedProtocolError("Updates were not negotiated");
    if (this.end) return "ignored";
    const current = this.snapshot?.revision ?? -1;
    const revision =
      event.type === "end" ? event.revision : event.feed.revision;
    if (revision < current) return "ignored";
    if (event.type === "end") {
      if (revision !== current || this.needsSnapshot) return this.#refresh();
      this.#event = event;
      return "ended";
    }
    if (
      revision === current &&
      (!this.needsSnapshot || event.type === "update")
    )
      return "ignored";
    if (
      event.type === "update" &&
      (this.needsSnapshot || event.baseRevision !== current)
    )
      return this.#refresh();
    const next = this.#history.apply(event.feed, checkFeedLimits);
    if (!next) return "refresh";
    Object.freeze(next.items);
    Object.freeze(next);
    this.#event = event;
    return "applied";
  }
  #refresh(): Delivery {
    this.#history.invalidate();
    return "refresh";
  }
}

/** Seek by rebuilding a bounded prefix. No clocks, actions or transport callbacks. */
export function replayFeed(
  events: readonly unknown[],
  agreement: FeedAgreement,
  count = events.length,
) {
  if (
    events.length > MAX_RECORDING_EVENTS ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > events.length
  )
    throw new FeedProtocolError(
      "Expected 1–512 events and a valid replay position",
    );
  const first = decodeFeedEvent(events[0]);
  if (first.type !== "snapshot")
    throw new FeedProtocolError("Start a recording with a snapshot");
  const reader = new FeedReader(first, agreement);
  for (let i = 0; i < count; i++) reader.receive(events[i]);
  return reader;
}
