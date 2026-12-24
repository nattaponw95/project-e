import { expect, it } from "vitest";
import { MAX_PLAYERS } from "./protocol";
import { SUITS, firstFree } from "./looks";

it("gives the wanted suit unless it is taken or does not exist", () => {
  expect(firstFree(SUITS, 5, [0, 1])).toBe(5);
  expect(firstFree(SUITS, 5, [5, 0])).toBe(1);
  for (const bad of [NaN, -1, 1.5, SUITS.length]) expect(firstFree(SUITS, bad, [0])).toBe(1);
});

it("has a suit for everyone in a full room", () => {
  expect(SUITS.length).toBeGreaterThanOrEqual(MAX_PLAYERS);
});
