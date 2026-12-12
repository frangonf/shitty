// @vitest-environment node
import Ajv from "ajv";
import { describe, it, expect } from "vitest";
import {
  decodeFeedEvent,
  decodeFeedOffer,
  FeedProtocolError,
} from "@shittyui/core";
import eventSchema from "./event.schema.json?raw";
import offerSchema from "./offer.schema.json?raw";
import examples from "./vectors.json?raw";
import recording from "./recording.json?raw";

const validator = new Ajv({ strict: true });
const event = validator.compile(JSON.parse(eventSchema) as object);
const offer = validator.compile(JSON.parse(offerSchema) as object);
const vectors = JSON.parse(examples) as {
  offers: [boolean, unknown][];
  valid: unknown[];
  invalid: unknown[];
  runtimeInvalid: unknown[];
};

describe("ShittyUI protocol conformance", () => {
  it.each(vectors.offers)("matches offer validity %s", (expected, raw) => {
    expect(offer(raw)).toBe(expected);
    if (expected) expect(decodeFeedOffer(raw)).toEqual(raw);
    else expect(() => decodeFeedOffer(raw)).toThrow(FeedProtocolError);
  });
  it.each([...vectors.valid, ...(JSON.parse(recording) as unknown[])])(
    "accepts valid event %#",
    (raw) => {
      expect(event(raw), validator.errorsText(event.errors)).toBe(true);
      expect(decodeFeedEvent(raw)).toEqual(raw);
    },
  );
  it.each(vectors.invalid)("rejects invalid event %#", (raw) => {
    expect(event(raw)).toBe(false);
    expect(() => decodeFeedEvent(raw)).toThrow(FeedProtocolError);
  });
  it.each(vectors.runtimeInvalid)(
    "enforces semantic invariants after structural validation %#",
    (raw) => {
      expect(event(raw)).toBe(true);
      expect(() => decodeFeedEvent(raw)).toThrow(FeedProtocolError);
    },
  );
});
