import { expect, it } from "vitest";
import { createRound, type Round } from "../shared/game";
import { DELAY_MS, Timeline } from "./timeline";

const base = createRound([0, 1]);
const snap = (tick: number, x: number, over = false): Round =>
  ({ ...base, tick, over, players: base.players.map((p) => ({ ...p, x })) });
const xAt = (t: Timeline, now: number) => t.at(now + DELAY_MS)?.players[0]!.x;

it("has nothing to draw before the first update", () => {
  expect(new Timeline().at(0)).toBeUndefined();
});

it("moves evenly even when an update arrives late", () => {
  const t = new Timeline();
  t.push(snap(0, 0), 1000);
  t.push(snap(1, 20), 1050);
  t.push(snap(2, 40), 1180); // 80 ms late
  t.push(snap(3, 60), 1181);
  expect([1000, 1025, 1050, 1075].map((now) => Math.round(xAt(t, now)!))).toEqual([0, 10, 20, 30]);
});

it("holds the last position when updates stop", () => {
  const t = new Timeline();
  t.push(snap(0, 0), 1000);
  t.push(snap(1, 20), 1050);
  expect(xAt(t, 5000)).toBe(20);
});

it("starts over on a new round and takes a same-tick correction", () => {
  const t = new Timeline();
  t.push(snap(900, 500), 1000);
  t.push(snap(900, 500, true), 1050);
  expect(t.at(1000)?.over).toBe(true);
  t.push(snap(1, 0), 4000);
  expect(xAt(t, 4000)).toBe(0);
});
