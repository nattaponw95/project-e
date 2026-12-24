import { expect, it } from "vitest";
import { botInput } from "./bot";
import { Cell, SQUEEZE_ORDER, SQUEEZE_START, createRound, playerTile, step, tileAt } from "./game";
import { seeded } from "./seeded";

const play = (seed: number, bots: number[]) => {
  const rng = seeded(seed);
  const r = createRound([0, 1, 2, 3].slice(0, Math.max(2, bots.length)), rng);
  while (!r.over) step(r, Object.fromEntries(bots.map((id) => [id, botInput(r, id, rng)])), rng);
  return r;
};

it("digs through to an idle player without ever blowing itself up", () => {
  const rounds = Array.from({ length: 10 }, (_, i) => play(i + 1, [1]));
  expect(rounds.map((r) => r.winner)).toEqual(rounds.map(() => 1));
  // Crossing the whole map takes most of the two minutes, so not every game beats the walls.
  expect(rounds.filter((r) => r.tick < SQUEEZE_START).length).toBeGreaterThan(5);
}, 30_000);

it("does not drop a bomb it cannot get away from", () => {
  const r = createRound([0, 1], () => 0.99);
  r.cells[tileAt(1, 0)] = r.cells[tileAt(0, 1)] = Cell.Block;
  expect(botInput(r, 0, () => 0)).toEqual({ dir: null, bomb: false });
});

it("walks inwards when the walls start to fall", () => {
  const r = createRound([0, 1], () => 0.99);
  r.tick = SQUEEZE_START - 60;
  for (let i = 0; i < 120; i++) step(r, { 0: { ...botInput(r, 0), bomb: false } });
  expect(r.players[0]!.alive).toBe(true);
  expect(SQUEEZE_ORDER.indexOf(playerTile(r.players[0]!))).toBeGreaterThan(14);
});

it("four bots always finish a round", () => {
  for (let seed = 1; seed <= 3; seed++) expect(play(seed, [0, 1, 2, 3]).over).toBe(true);
}, 30_000);
