// @vitest-environment node
import Ajv from "ajv";
import { describe, it, expect } from "vitest";
import {
  decodeFeedAgreement,
  decodeFeedEvent,
  decodeFeedOffer,
  FeedProtocolError,
  FeedReader,
  FEED_FEATURES,
  type FeedAction,
  type Delivery,
} from "@shittyui/core";
import agreementSchema from "./agreement.schema.json?raw";
import eventSchema from "./event.schema.json?raw";
import offerSchema from "./offer.schema.json?raw";
import examples from "./vectors.json?raw";
import recording from "./recording.json?raw";

const validator = new Ajv({ strict: true });
const event = validator.compile(JSON.parse(eventSchema) as object);
const offer = validator.compile(JSON.parse(offerSchema) as object);
const agreement = validator.compile(JSON.parse(agreementSchema) as object);
const recorded = JSON.parse(recording) as unknown[];
const vectors = JSON.parse(examples) as {
  agreements: [boolean, unknown][];
  streams: {
    name: string;
    agreement: unknown;
    steps: [number, Delivery | "rejected", number, FeedAction[]][];
  }[];
  offers: [boolean, unknown][];
  valid: unknown[];
  invalid: unknown[];
  runtimeInvalid: unknown[];
};

describe("ShittyUI protocol conformance", () => {
  it.each(vectors.agreements)(
    "matches agreement validity %s",
    (expected, raw) => {
      expect(agreement(raw), validator.errorsText(agreement.errors)).toBe(
        expected,
      );
      if (expected) expect(decodeFeedAgreement(raw)).toEqual(raw);
      else expect(() => decodeFeedAgreement(raw)).toThrow(FeedProtocolError);
    },
  );
  it.each(vectors.streams)(
    "enforces the $name stream",
    ({ agreement, steps }) => {
      const reader = new FeedReader(
        decodeFeedEvent(recorded[0]),
        decodeFeedAgreement(agreement),
      );
      const available = () =>
        FEED_FEATURES.filter(
          (action) => action !== "updates" && reader.canOffer(action),
        );
      expect(available()).toEqual([]);
      for (const [index, delivery, revision, actions] of steps) {
        const receive = () => reader.receive(recorded[index]);
        if (delivery === "rejected") expect(receive).toThrow(FeedProtocolError);
        else expect(receive()).toBe(delivery);
        expect(reader.snapshot?.revision).toBe(revision);
        expect(available()).toEqual(actions);
      }
    },
  );
  it.each(vectors.offers)("matches offer validity %s", (expected, raw) => {
    expect(offer(raw)).toBe(expected);
    if (expected) expect(decodeFeedOffer(raw)).toEqual(raw);
    else expect(() => decodeFeedOffer(raw)).toThrow(FeedProtocolError);
  });
  it.each([...vectors.valid, ...recorded])("accepts valid event %#", (raw) => {
    expect(event(raw), validator.errorsText(event.errors)).toBe(true);
    expect(decodeFeedEvent(raw)).toEqual(raw);
  });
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
