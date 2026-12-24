import { expect, it, vi } from "vitest";
import { createRound, kill, PLACE_TICKS, playerTile, step, SUDDEN_DEATH_START, TICKS_PER_SECOND, type Round } from "../shared/game";
import { playRound } from "./sound";

function advance(r: Round, bomb = false) {
  const prev = structuredClone(r);
  step(r, { 0: { dir: null, bomb } });
  const play = vi.fn();
  playRound(r, prev, 0, play);
  return play.mock.calls;
}

it("rings the start bell once and stays quiet on a mid-round join", () => {
  const r = createRound([0, 1]);
  const play = vi.fn();
  step(r, {});
  playRound(r, undefined, 0, play);
  expect(play.mock.calls).toEqual([["start"]]);
  r.tick = 500;
  r.bombs.push({ tile: 0, owner: 0, fuse: TICKS_PER_SECOND, range: 2 });
  playRound(r, undefined, 0, play);
  expect(play).toHaveBeenCalledTimes(1);
});

it("waits for confirmed placement and ignores rejected presses and old bombs", () => {
  const r = createRound([0, 1]);
  expect(advance(r, true)).toEqual([]);
  for (let i = 1; i < PLACE_TICKS; i++) expect(advance(r)).toEqual([]);
  expect(advance(r)).toEqual([["place", 1]]);
  expect(advance(r, true)).toEqual([]);
  for (let i = 0; i < PLACE_TICKS; i++) expect(advance(r)).toEqual([]);
});

it("plays a single blast for a chain reaction and ignores items burned in it", () => {
  const r = createRound([0, 1], () => 1);
  r.bombs.push({ tile: 4, owner: 0, fuse: 1, range: 2 }, { tile: 6, owner: 1, fuse: 40, range: 2 });
  r.items[7] = "speed";
  expect(advance(r)).toEqual([["blast", 1]]);
  expect(r.items[7]).toBeNull();
  expect(r.bombs).toHaveLength(0);
  expect(advance(r)).toEqual([]);
});

it("prioritizes the local pickup even with a maxed stat and simultaneous pickups", () => {
  const r = createRound([0, 1]);
  const other = playerTile(r.players[1]!);
  r.items[other] = "range";
  expect(advance(r)).toEqual([["pickup", 0.36]]);
  r.players[0]!.bombs = 8;
  r.items[0] = "bomb";
  r.items[other] = "speed";
  expect(advance(r)).toEqual([["pickup", 1]]);
  expect(advance(r)).toEqual([]);
});

it("warns only for your own bomb and distinguishes sudden death from quiet arena drops", () => {
  const r = createRound([0, 1]);
  r.bombs.push({ tile: 0, owner: 0, fuse: TICKS_PER_SECOND + 1, range: 2 });
  r.bombs.push({ tile: 1, owner: 1, fuse: TICKS_PER_SECOND + 2, range: 2 });
  expect(advance(r)).toEqual([["tick"]]);
  expect(advance(r)).toEqual([]);
  r.bombs = [];
  r.tick = SUDDEN_DEATH_START - 3 * TICKS_PER_SECOND - 1;
  const cues = Array.from({ length: 3 * TICKS_PER_SECOND + 1 }, () => advance(r)).flat();
  expect(cues).toEqual([["tick"], ["tick"], ["tick"], ["danger"]]);
  r.drops = [{ tile: 1, at: r.tick + 1 }];
  expect(advance(r)).toEqual([["place", 0.22]]);
  expect(advance(r)).toEqual([]);
});

it("marks your own elimination, celebrates a local win and skips victory for draws", () => {
  const r = createRound([0, 1]);
  const prev = structuredClone(r);
  for (const p of r.players) r.bombs.push({ tile: playerTile(p), owner: p.id, fuse: 1, range: 2 });
  expect(advance(r)).toEqual([["blast", 1], ["out", 1, 0.16]]);
  expect(r.winner).toBeNull();

  const end = structuredClone(prev);
  kill(end, 1); // another player disconnects, ending the round without a new tick
  const play = vi.fn();
  playRound(end, prev, 0, play);
  playRound(end, end, 0, play);
  expect(play.mock.calls).toEqual([["win", 1, 0.32]]);
});
