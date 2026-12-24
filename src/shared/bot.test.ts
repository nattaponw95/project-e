import { expect, it } from "vitest";
import { botInput } from "./bot";
import { Cell, DROP_WARNING_TICKS, FUSE_TICKS, SUDDEN_DEATH_START, TICKS_PER_SECOND, W, createRound, step, tileAt } from "./game";
import { seeded } from "./seeded";

const play = (seed: number, bots: number[]) => {
  const rng = seeded(seed);
  const r = createRound([0, 1, 2, 3].slice(0, Math.max(2, bots.length)), rng);
  // A guard against stuck simulations. Bots can evade five drops per second for over a minute.
  const deadline = SUDDEN_DEATH_START + 5 * 60 * TICKS_PER_SECOND;
  while (!r.over && r.tick < deadline)
    step(r, Object.fromEntries(bots.map((id) => [id, botInput(r, id, rng)])), rng);
  return r;
};

it("digs through to an idle player without ever blowing itself up", () => {
  const rounds = Array.from({ length: 10 }, (_, i) => play(i + 1, [1]));
  expect(rounds.map((r) => r.winner)).toEqual(rounds.map(() => 1));
  expect(rounds.filter((r) => r.tick < SUDDEN_DEATH_START).length).toBeGreaterThan(5);
}, 30_000);

it("does not drop a bomb it cannot get away from", () => {
  const r = createRound([0, 1], () => 0.99);
  r.cells[tileAt(1, 0)] = r.cells[tileAt(0, 1)] = Cell.Block;
  expect(botInput(r, 0, () => 0)).toEqual({ dir: null, bomb: false });
});

it("escapes a marked bomb at the opposite end of the lane before it lands", () => {
  const r = createRound([0, 1], () => 0.99);
  r.tick = SUDDEN_DEATH_START;
  r.nextWarning = r.tick + DROP_WARNING_TICKS + FUSE_TICKS;
  r.drops = [{ tile: tileAt(W - 1, 0), at: r.tick + DROP_WARNING_TICKS }];
  expect(botInput(r, 0)).toEqual({ dir: "down", bomb: false });
  for (let i = 0; i < DROP_WARNING_TICKS + FUSE_TICKS; i++)
    step(r, { 0: botInput(r, 0, () => 0.99) }, () => 0.99);
  expect(r.players[0]!.alive).toBe(true);
  expect(r.flames[0]).toBeTruthy();
});

it("finishes four-bot rounds even when the last pair survives a minute of sudden death", () => {
  for (let seed = 1; seed <= 3; seed++) expect(play(seed, [0, 1, 2, 3]).over).toBe(true);
}, 30_000);
