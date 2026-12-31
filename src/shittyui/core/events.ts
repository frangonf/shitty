import {
  decodeShittyUiSnapshot,
  type ShittyUiSnapshot,
  type FeedItem,
} from "./semanticSnapshot.js";

/** Experimental embedding envelope. Independent of the Rust snapshot version. */
export const FEED_PROTOCOL = 1;

export const FEED_FEATURES = Object.freeze([
  "updates",
  "copy",
  "share",
  "input",
  "reuse",
  "completions",
] as const);
export type FeedFeature = (typeof FEED_FEATURES)[number];
export type FeedAction = Exclude<FeedFeature, "updates">;

export interface FeedOffer {
  versions: number[];
  features: string[];
}

export interface FeedAgreement {
  readonly version: typeof FEED_PROTOCOL;
  readonly features: readonly FeedFeature[];
}

export interface FeedIdentity {
  session: string;
  epoch: string;
}

type Envelope = FeedIdentity & { version: typeof FEED_PROTOCOL };

export type FeedEvent = Envelope &
  (
    | { type: "snapshot"; feed: ShittyUiSnapshot }
    | {
        type: "update";
        baseRevision: number;
        feed: ShittyUiSnapshot & { retained: [number, number] };
      }
    | { type: "end"; revision: number; reason: "exited" | "disconnected" }
  );

export class FeedProtocolError extends Error {}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new FeedProtocolError("Expected a feed message");
  }
  return value as Record<string, unknown>;
}

function fields(data: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(data).some((key) => !allowed.includes(key))) {
    throw new FeedProtocolError("Unexpected feed message field");
  }
}

function counter(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._-]{1,128}$/u.test(value);
}

/** Project only the attachment identity. An initial event may supply both fields. */
export function decodeFeedIdentity(value: unknown): FeedIdentity {
  const { session, epoch } = record(value);
  if (!identifier(session) || !identifier(epoch)) {
    throw new FeedProtocolError("Invalid feed identity");
  }
  return Object.freeze({ session, epoch });
}

/** Validate a host-owned decision. Only negotiation can determine the local policy intersection. */
export function decodeFeedAgreement(value: unknown): FeedAgreement {
  const data = record(value);
  fields(data, ["version", "features"]);
  const { version, features } = data;
  if (
    version !== FEED_PROTOCOL ||
    !Array.isArray(features) ||
    features.length > FEED_FEATURES.length
  )
    throw new FeedProtocolError("Invalid feed agreement");
  const known = new Set<string>(FEED_FEATURES);
  const accepted: FeedFeature[] = [];
  for (const feature of features) {
    if (typeof feature !== "string" || !known.delete(feature))
      throw new FeedProtocolError("Unknown or duplicate feed feature");
    accepted.push(feature as FeedFeature);
  }
  if (
    !accepted.includes("input") &&
    (accepted.includes("reuse") || accepted.includes("completions"))
  )
    throw new FeedProtocolError("Editing features require input");
  return Object.freeze({ version, features: Object.freeze(accepted) });
}

export function decodeFeedOffer(value: unknown): FeedOffer {
  const data = record(value);
  fields(data, ["versions", "features"]);
  const { versions, features } = data;
  if (
    !Array.isArray(versions) ||
    !versions.length ||
    versions.length > 16 ||
    !versions.every((v): v is number => counter(v) && v > 0) ||
    new Set(versions).size !== versions.length ||
    !Array.isArray(features) ||
    features.length > 32 ||
    !features.every(identifier) ||
    new Set(features).size !== features.length
  ) {
    throw new FeedProtocolError("Invalid feed offer");
  }
  return { versions, features };
}

/** The local host supplies its authorized subset. A remote claim cannot grant input. */
export function negotiateFeed(
  remote: unknown,
  local: readonly FeedFeature[],
): FeedAgreement | null {
  const offer = decodeFeedOffer(remote);
  if (!offer.versions.includes(FEED_PROTOCOL)) return null;
  const shared = FEED_FEATURES.filter(
    (f) => local.includes(f) && offer.features.includes(f),
  );
  return decodeFeedAgreement({
    version: FEED_PROTOCOL,
    features: shared.includes("input")
      ? shared
      : shared.filter((f) => f !== "reuse" && f !== "completions"),
  });
}

// Own only the documented payload. Extension fields can be arbitrarily
// nested, so never retain them or freeze objects belonging to the caller.
function ownItem(item: FeedItem): FeedItem {
  const output = item.output.slice();
  Object.freeze(output);
  const common = { id: item.id, output, outputTruncated: item.outputTruncated };
  if (item.kind === "shellOutput")
    return Object.freeze({ ...common, kind: item.kind });
  return Object.freeze({
    ...common,
    kind: item.kind,
    phase: item.phase,
    command: item.command,
    workingDirectory: item.workingDirectory,
    commandTruncated: item.commandTruncated,
    cursorOffset: item.cursorOffset,
    exitStatus: item.exitStatus,
    ...(item.durationMs === undefined ? {} : { durationMs: item.durationMs }),
  });
}

export function decodeFeedEvent(value: unknown): FeedEvent {
  const data = record(value);
  const { version, type } = data;
  const { session, epoch } = decodeFeedIdentity(data);
  if (version !== FEED_PROTOCOL)
    throw new FeedProtocolError("Invalid feed version");
  const header: Envelope = { version, session, epoch };
  const common = ["version", "session", "epoch", "type"];
  if (type === "end") {
    fields(data, [...common, "revision", "reason"]);
    const { revision, reason } = data;
    if (
      !counter(revision) ||
      (reason !== "exited" && reason !== "disconnected")
    ) {
      throw new FeedProtocolError("Invalid end event");
    }
    return Object.freeze({ ...header, type, revision, reason });
  }
  if (type !== "snapshot" && type !== "update")
    throw new FeedProtocolError("Unknown feed event");
  const raw = record(data.feed);
  let feed: ShittyUiSnapshot;
  try {
    feed = decodeShittyUiSnapshot(raw);
  } catch (cause) {
    throw new FeedProtocolError("Invalid semantic payload", { cause });
  }
  checkFeedLimits(feed);
  feed.items = feed.items.map(ownItem);
  Object.freeze(feed.items);
  if (type === "snapshot") {
    fields(data, [...common, "feed"]);
    if ("retained" in raw)
      throw new FeedProtocolError("A full snapshot cannot retain history");
    return Object.freeze({ ...header, type, feed: Object.freeze(feed) });
  }
  fields(data, [...common, "feed", "baseRevision"]);
  const { baseRevision } = data;
  const { retained } = raw;
  if (
    !counter(baseRevision) ||
    baseRevision >= feed.revision ||
    !Array.isArray(retained) ||
    retained.length !== 2 ||
    !counter(retained[0]) ||
    !retained[0] ||
    !counter(retained[1]) ||
    !retained[1]
  ) {
    throw new FeedProtocolError("Invalid feed update base");
  }
  const range: [number, number] = [retained[0], retained[1]];
  Object.freeze(range);
  return Object.freeze({
    ...header,
    type,
    baseRevision,
    feed: Object.freeze({ ...feed, retained: range }),
  });
}

/** Apply the same resource limits to each payload and reconstructed history. */
export function checkFeedLimits(feed: ShittyUiSnapshot) {
  let total = 0;
  let lines = 0;
  let frozen = 0;
  for (const item of feed.items) {
    const size = item.output.reduce((sum, line) => sum + line.length, 0);
    total += size;
    lines += item.output.length;
    if (item.kind === "shellOutput" || item.phase === "completed") frozen++;
    if (
      size > 1_048_576 ||
      total > 10_485_760 ||
      lines > 14_000 ||
      frozen > 200 ||
      (item.kind === "command" && (item.workingDirectory?.length ?? 0) > 65_536)
    ) {
      throw new FeedProtocolError("Feed exceeds reader limits");
    }
  }
}
