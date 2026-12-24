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

it("finishes the last explosion under the result banner without changing the final snapshot", () => {
  const t = new Timeline();
  const final = { ...snap(20, 50, true), flames: [0, 2, 10] };
  t.push(final, 1000);
  expect(t.at(1000 + DELAY_MS)?.flames).toEqual([0, 2, 10]);
  expect(t.at(1200 + DELAY_MS)?.flames).toEqual([0, 0, 6]);
  expect(t.at(1500 + DELAY_MS)?.flames).toEqual([0, 0, 0]);
  expect(t.latest()?.flames).toEqual([0, 2, 10]);
});

it("keeps live danger visible during a gap in server updates", () => {
  const t = new Timeline();
  t.push({ ...snap(20, 50), flames: [3] }, 1000);
  expect(t.at(1500 + DELAY_MS)?.flames).toEqual([3]);
});

it("starts over on a new round and takes a same-tick correction", () => {
  const t = new Timeline();
  t.push(snap(900, 500), 1000);
  t.push(snap(900, 500, true), 1050);
  expect(t.at(1000)?.over).toBe(true);
  t.push(snap(1, 0), 4000);
  expect(xAt(t, 4000)).toBe(0);
});

it("presents each raw tick once, including frames missed between draws and the end of a round", () => {
  const t = new Timeline();
  const seen: [number | undefined, number, number][] = [];
  const record = (r: Round, prev?: Round) => seen.push([prev?.tick, r.tick, r.players[0]!.x]);
  t.push(snap(1, 10), 1000);
  t.push(snap(2, 20), 1050);
  t.push(snap(3, 30, true), 1100);
  t.at(1025 + DELAY_MS, record);
  t.at(1040 + DELAY_MS, record);
  expect(seen).toEqual([[undefined, 1, 10]]);
  t.at(1120 + DELAY_MS, record);
  t.at(1190 + DELAY_MS, record);
  t.push(snap(1, 0), 4000);
  t.at(4000, record);
  expect(seen).toEqual([[undefined, 1, 10], [1, 2, 20], [2, 3, 30], [undefined, 1, 0]]);
});

it("skips stale effects on tab restore but keeps fresh ticks during a server time jump", () => {
  const t = new Timeline();
  const seen: number[] = [];
  const record = (r: Round) => seen.push(r.tick);
  t.push(snap(1, 0), 1000);
  t.at(1900, record);
  expect(seen).toEqual([]);
  t.push(snap(20, 10), 1950);
  t.push(snap(2400, 10), 2000);
  t.at(2000 + DELAY_MS, record);
  expect(seen).toEqual([20, 2400]);
});
