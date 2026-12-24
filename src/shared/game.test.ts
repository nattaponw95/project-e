import { describe, expect, it } from "vitest";
import {
  BODY, Cell, DROP_RANGE, DROP_WARNING_TICKS, FLAME_TICKS, FUSE_TICKS, H, PLACE_TICKS, SUDDEN_DEATH_START, TICKS_PER_SECOND, UNIT, W,
  canEnter, createRound, kill, playerTile, scoreRound, step, tileAt,
  type Dir, type Input, type Round,
} from "./game";
import { seeded } from "./seeded";

const NO_BLOCKS = () => 0.99; // also means: destroyed blocks drop nothing
const ALL_BLOCKS = () => 0;

const arena = (players = 2) => createRound([0, 1, 2, 3].slice(0, players), NO_BLOCKS);
const run = (r: Round, ticks: number, inputs: Record<number, Input> = {}, rng = NO_BLOCKS) => {
  for (let i = 0; i < ticks; i++) step(r, inputs, rng);
};
const go = (dir: Dir | null, bomb = false): Record<number, Input> => ({ 0: { dir, bomb } });
const put = (r: Round, id: number, x: number, y: number) => Object.assign(r.players[id]!, { x: x * UNIT, y: y * UNIT });
const addBomb = (r: Round, x: number, y: number, fuse = 1, range = 2, owner = 1) =>
  r.bombs.push({ tile: tileAt(x, y), owner, range, fuse });
const burning = (r: Round) => r.flames.flatMap((f, i) => (f ? [`${i % W},${Math.floor(i / W)}`] : [])).sort();

describe("map", () => {
  it("has pillars, blocks and clear corners", () => {
    const r = createRound([0, 1, 2, 3], ALL_BLOCKS);
    expect(r.cells).toHaveLength(W * H);
    expect(r.cells[tileAt(1, 1)]).toBe(Cell.Wall);
    expect(r.cells[tileAt(2, 0)]).toBe(Cell.Block);
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [12, 10], [11, 10], [12, 9], [12, 0], [0, 10]] as const)
      expect(r.cells[tileAt(x, y)]).toBe(Cell.Empty);
  });

  it("lets a player survive their first bomb even when fully boxed in", () => {
    const r = createRound([0, 1], ALL_BLOCKS);
    run(r, 6, go("right"));
    run(r, 1, go(null, true));
    run(r, 12, go("left"));
    run(r, FUSE_TICKS + FLAME_TICKS, go("down"));
    expect(r.cells[tileAt(2, 0)]).toBe(Cell.Empty);
    expect(r.players[0]!.alive).toBe(true);
  });
});

describe("movement", () => {
  it("moves smoothly and stops exactly at the edge", () => {
    const r = arena();
    step(r, go("right"));
    expect(r.players[0]).toMatchObject({ x: 18, y: 0 });
    run(r, 200, go("right"));
    expect(r.players[0]).toMatchObject({ x: 12 * UNIT, y: 0 });
  });

  it("stops at blocks and pillars", () => {
    const r = arena();
    r.cells[tileAt(2, 0)] = Cell.Block;
    run(r, 50, go("right"));
    expect(r.players[0]!.x).toBe(UNIT);
    run(r, 50, go("down")); // (1,1) is a pillar and the player is dead centre above it
    expect(r.players[0]).toMatchObject({ x: UNIT, y: 0 });
  });

  it.each([[140, 200], [60, 0]])("slides round the corner from x=%i into lane x=%i", (from, lane) => {
    const r = arena();
    r.players[0]!.x = from;
    run(r, 30, go("down"));
    expect(r.players[0]!.x).toBe(lane);
    expect(r.players[0]!.y).toBeGreaterThan(UNIT);
  });

  it("does not slide into a lane that is blocked", () => {
    const r = arena();
    r.players[0]!.x = 140;
    r.cells[tileAt(2, 1)] = Cell.Block;
    step(r, go("down")); // one tick: jittering back and forth would hide over an even number
    expect(r.players[0]).toMatchObject({ x: 140, y: 0 });
  });

  it("does not slide when barely off centre", () => {
    const r = arena();
    r.players[0]!.x = 110;
    step(r, go("down"));
    expect(r.players[0]).toMatchObject({ x: 110, y: 0 });
  });

  it("can leave its own bomb but not walk back onto it", () => {
    const r = arena();
    step(r, go("right", true));
    run(r, 10, go("right"));
    expect(playerTile(r.players[0]!)).toBe(tileAt(2, 0));
    run(r, 20, go("left"));
    expect(r.players[0]!.x).toBe(UNIT);
  });
});

describe("body blocking", () => {
  it("stops a player at another one, who can still walk away", () => {
    const r = arena();
    put(r, 1, 4, 0);
    run(r, 50, go("right"));
    expect(r.players[0]).toMatchObject({ x: 4 * UNIT - BODY, y: 0 });
    run(r, 5, { 1: { dir: "right", bomb: false } });
    expect(r.players[1]!.x).toBe(4 * UNIT + 5 * 18);
    expect(r.players[0]!.x).toBe(4 * UNIT - BODY); // blocked, not pushed or dragged
  });

  it("also blocks sliding round a corner", () => {
    const r = arena();
    r.players[0]!.x = 140;
    Object.assign(r.players[1]!, { x: 230, y: 0 });
    run(r, 10, go("down")); // wants lane x=200, which the other player is leaning into
    expect(r.players[0]).toMatchObject({ x: 150, y: 0 });
  });

  it("can trap someone with their own bomb", () => {
    const r = arena(3); // the third player only keeps the round going
    put(r, 1, 1, 0);
    r.cells[tileAt(0, 1)] = Cell.Block;
    run(r, PLACE_TICKS + FUSE_TICKS + 1, go("right", true));
    expect(r.players[0]!.alive).toBe(false);
  });

  it("ignores dead players", () => {
    const r = arena(3);
    put(r, 1, 4, 0);
    r.players[1]!.alive = false;
    put(r, 2, 0, 10);
    run(r, 100, go("right"));
    expect(r.players[0]!.x).toBe(12 * UNIT);
  });

  it("gives neither seat the edge in a race for the same gap", () => {
    const winner = (firstTick: number) => {
      const r = arena();
      r.tick = firstTick;
      put(r, 0, 2, 0);
      put(r, 1, 4, 0);
      run(r, 20, { 0: { dir: "right", bomb: false }, 1: { dir: "left", bomb: false } });
      expect(r.players[1]!.x - r.players[0]!.x).toBe(BODY);
      return r.players[0]!.x - 200 > 400 - r.players[1]!.x ? 0 : 1;
    };
    expect([winner(0), winner(1)].sort()).toEqual([0, 1]);
  });
});

describe("bombs", () => {
  it("explode after the fuse as a cross that pillars stop", () => {
    const r = arena();
    put(r, 0, 12, 0);
    addBomb(r, 2, 1, FUSE_TICKS); // pillars on both sides
    run(r, FUSE_TICKS - 1);
    expect(burning(r)).toEqual([]);
    step(r, {});
    expect(burning(r)).toEqual(["2,0", "2,1", "2,2", "2,3"]);
    run(r, FLAME_TICKS);
    expect(burning(r)).toEqual([]);
  });

  it("limits how many a player has out, and one per tile", () => {
    const r = arena();
    r.players[0]!.bombs = 2;
    run(r, 10, go(null, true));
    expect(r.bombs).toHaveLength(1);
    for (const x of [2, 4]) { put(r, 0, x, 0); run(r, 10, go(null, true)); }
    expect(r.bombs).toHaveLength(2);
  });

  it("take a moment to set down, standing still", () => {
    const r = arena();
    step(r, go("right", true));
    run(r, PLACE_TICKS - 1, go("right"));
    expect(r.players[0]).toMatchObject({ x: 0, facing: "down" });
    expect(r.bombs).toHaveLength(0);
    step(r, go("right"));
    expect(r.bombs).toMatchObject([{ tile: 0, fuse: FUSE_TICKS - 1 }]);
    expect(r.players[0]).toMatchObject({ x: 18, facing: "right", placing: 0 });
  });

  it("never appear if the player dies while setting one down", () => {
    const r = arena(3);
    step(r, go(null, true));
    r.flames[0] = 5;
    run(r, 5);
    expect(r.players[0]!.alive).toBe(false);
    expect(r.bombs).toHaveLength(0);
  });

  it("go to whoever is quicker when two players share a tile", () => {
    const r = arena();
    r.players[0]!.x = 160;
    Object.assign(r.players[1]!, { x: 240, y: 0 });
    run(r, 5, { 0: { dir: null, bomb: true }, 1: { dir: null, bomb: true } });
    expect(r.bombs).toHaveLength(1);
  });

  it("set each other off in the same tick", () => {
    const r = arena();
    put(r, 0, 12, 0);
    addBomb(r, 0, 4, 1);
    addBomb(r, 2, 4, 50);
    addBomb(r, 4, 4, 50);
    step(r, {});
    expect(r.bombs).toHaveLength(0);
    expect(burning(r)).toContain("6,4");
  });

  it("break only the first block, even when two go off together", () => {
    const r = arena();
    put(r, 0, 12, 0);
    r.cells[tileAt(4, 4)] = r.cells[tileAt(5, 4)] = Cell.Block;
    addBomb(r, 2, 4, 1, 5);
    addBomb(r, 3, 4, 1, 5);
    step(r, {});
    expect(r.cells[tileAt(4, 4)]).toBe(Cell.Empty);
    expect(r.cells[tileAt(5, 4)]).toBe(Cell.Block);
  });

  it("explode when placed in lingering fire", () => {
    const r = arena();
    r.flames[tileAt(6, 4)] = 5;
    addBomb(r, 6, 4, 50);
    step(r, {});
    expect(r.bombs).toHaveLength(0);
  });
});

describe("items", () => {
  it("raise stats up to a cap", () => {
    const r = arena();
    const p = r.players[0]!;
    for (const item of ["bomb", "range", "speed"] as const)
      for (let i = 0; i < 20; i++) { r.items[playerTile(p)] = item; step(r, {}); }
    expect(p).toMatchObject({ bombs: 8, range: 8, speed: 33 });
  });

  it("drop from a block and survive that blast, but burn in the next", () => {
    const r = arena();
    put(r, 0, 12, 0);
    r.cells[tileAt(4, 4)] = Cell.Block;
    addBomb(r, 3, 4);
    step(r, {}, () => 0);
    run(r, FLAME_TICKS);
    expect(r.items[tileAt(4, 4)]).toBe("bomb");
    addBomb(r, 3, 4);
    step(r, {});
    expect(r.items[tileAt(4, 4)]).toBeNull();
  });
});

describe("sudden death", () => {
  it("marks a walkable tile before landing a neutral bomb there, without adding walls", () => {
    const r = arena();
    const cells = [...r.cells];
    run(r, SUDDEN_DEATH_START - 1);
    expect(r.drops).toEqual([]);
    step(r, {}, () => 0);
    expect(r.drops).toEqual([{ tile: 0, at: SUDDEN_DEATH_START + DROP_WARNING_TICKS }]);
    expect(canEnter(r, 0, 0)).toBe(true);
    run(r, DROP_WARNING_TICKS - 1, go(null, true));
    expect(r.players[0]!.placing).toBe(0);
    expect(r.bombs).toEqual([]);
    step(r, {});
    expect(r.drops).toEqual([]);
    expect(r.bombs).toEqual([{ tile: 0, owner: null, fuse: FUSE_TICKS, range: DROP_RANGE }]);
    expect(canEnter(r, 0, 0)).toBe(false);
    expect(r.cells).toEqual(cells);
    run(r, FUSE_TICKS - 1);
    expect(r.over).toBe(false);
    step(r, {});
    expect(r).toMatchObject({ over: true, winner: 1, drops: [] });
  });

  it("speeds up the drops while giving every target the full warning", () => {
    const gaps = [0, 10, 15, 18, 60].map((seconds) => {
      const r = arena();
      r.tick = SUDDEN_DEATH_START + seconds * TICKS_PER_SECOND - 1;
      step(r, {}, () => 0);
      const first = r.tick;
      expect(r.drops[0]!.at).toBe(first + DROP_WARNING_TICKS);
      const gap = r.nextWarning - first;
      run(r, gap, {}, () => 0);
      expect(r.drops.at(-1)).toEqual({ tile: 1, at: r.tick + DROP_WARNING_TICKS });
      return gap;
    });
    expect(gaps).toEqual([40, 20, 10, 4, 4]);
  });

  it("lands at most five bombs per second even late in sudden death", () => {
    const r = arena();
    r.tick = SUDDEN_DEATH_START + 60 * TICKS_PER_SECOND - 1;
    run(r, DROP_WARNING_TICKS, {}, () => 0);
    expect(r.bombs).toHaveLength(0);
    for (let seconds = 1; seconds <= 2; seconds++) {
      run(r, TICKS_PER_SECOND, {}, () => 0);
      expect(r.bombs).toHaveLength(5 * seconds);
    }
  });

  it("reaches both far edges from a corner without increasing player range", () => {
    const r = arena();
    r.tick = SUDDEN_DEATH_START - 1;
    step(r, {}, () => 0);
    run(r, DROP_WARNING_TICKS + FUSE_TICKS);
    expect(r.flames[tileAt(W - 1, 0)]).toBe(FLAME_TICKS);
    expect(r.flames[tileAt(0, H - 1)]).toBe(FLAME_TICKS);
    expect(burning(r)).toHaveLength(W + H - 1);
    expect(r.players[1]!.range).toBe(2);
  });

  it("stops arena fire at pillars and the first box in each direction", () => {
    const r = arena();
    r.tick = SUDDEN_DEATH_START;
    r.drops = [{ tile: tileAt(2, 1), at: r.tick + 1 }];
    r.cells[tileAt(2, 6)] = Cell.Block;
    run(r, FUSE_TICKS + 1);
    expect(burning(r)).toEqual(["2,0", "2,1", "2,2", "2,3", "2,4", "2,5", "2,6"]);
    expect(r.cells[tileAt(2, 6)]).toBe(Cell.Empty);
  });

  it("skips walls, boxes, flames, items, existing bombs and placements already in progress", () => {
    const r = createRound([0, 1], ALL_BLOCKS);
    r.tick = SUDDEN_DEATH_START - 1;
    r.flames[1] = 4;
    r.items[11] = "speed";
    addBomb(r, 12, 0, 50);
    step(r, go(null, true), () => 0);
    expect(r.drops[0]!.tile).toBe(tileAt(0, 1));
    run(r, PLACE_TICKS);
    expect(r.bombs.some((b) => b.owner === 0)).toBe(true);
  });

  it("waits for an available tile and still warns for the full duration", () => {
    const r = arena();
    r.tick = SUDDEN_DEATH_START - 1;
    r.cells.fill(Cell.Block);
    for (const p of r.players) r.cells[playerTile(p)] = Cell.Empty;
    step(r, { 0: { dir: null, bomb: true }, 1: { dir: null, bomb: true } });
    expect(r.drops).toEqual([]);
    r.cells[1] = Cell.Empty;
    step(r, {});
    expect(r.drops).toEqual([{ tile: 1, at: r.tick + DROP_WARNING_TICKS }]);
  });

  it("samples across the board and can chain on the very tick a bomb lands", () => {
    const r = arena();
    r.tick = SUDDEN_DEATH_START - 1;
    step(r, {}, () => 0.999);
    expect(r.drops[0]!.tile).toBe(tileAt(12, 10));
    addBomb(r, 10, 10, DROP_WARNING_TICKS);
    run(r, DROP_WARNING_TICKS);
    expect(burning(r)).toContain("12,8");
    expect(r.bombs).toEqual([]);
    expect(r.winner).toBe(0);
  });

  it("does not charge arena bombs to the player or block walking off them", () => {
    const r = arena();
    r.tick = SUDDEN_DEATH_START - 1;
    step(r, {}, () => 0);
    run(r, DROP_WARNING_TICKS);
    run(r, 6, go("right"));
    run(r, PLACE_TICKS + 1, go(null, true));
    expect(r.bombs.map((b) => b.owner)).toEqual([null, 0]);
  });
});

describe("ending a round", () => {
  it("last one standing wins", () => {
    const r = arena(3);
    addBomb(r, 0, 1);
    step(r, {});
    expect(r).toMatchObject({ over: false });
    addBomb(r, 12, 1);
    step(r, {});
    expect(r).toMatchObject({ over: true, winner: 1 });
  });

  it("is a draw when the last players die together", () => {
    const r = arena();
    put(r, 1, 2, 0);
    addBomb(r, 1, 0);
    step(r, {});
    expect(r).toMatchObject({ over: true, winner: null });
  });

  it("kills a player who walks into lingering fire", () => {
    const r = arena();
    r.flames[tileAt(1, 0)] = 10;
    run(r, 5, go("right"));
    expect(r).toMatchObject({ over: true, winner: 1 });
  });

  it("counts a disconnect as a death", () => {
    const r = arena();
    kill(r, 0);
    expect(r).toMatchObject({ over: true, winner: 1 });
  });

  it("first to three rounds wins the match, and draws do not count", () => {
    const wins = {};
    const won = (winner: number | null) => scoreRound(wins, { ...arena(), over: true, winner });
    expect([0, 1, null, 0, 1].map(won)).toEqual([null, null, null, null, null]);
    expect(won(0)).toBe(0);
  });
});

it("random games always finish and never break the lane or body rules", () => {
  const dirs = ["up", "down", "left", "right", null] as const;
  for (let seed = 1; seed <= 200; seed++) {
    const rng = seeded(seed);
    const r = createRound([0, 1, 2, 3], rng);
    const inputs: Record<number, Input> = {};
    while (!r.over) {
      for (let id = 0; id < 4; id++)
        if (rng() < 0.2) inputs[id] = { dir: dirs[Math.floor(rng() * 5)]!, bomb: rng() < 0.1 };
      step(r, inputs, rng);
      for (const p of r.players.filter((p) => p.alive)) {
        const ok = r.cells[playerTile(p)] === Cell.Empty && (p.x % UNIT === 0 || p.y % UNIT === 0)
          && p.x >= 0 && p.x <= (W - 1) * UNIT && p.y >= 0 && p.y <= (H - 1) * UNIT;
        if (!ok) throw new Error(`seed ${seed} tick ${r.tick}: ${JSON.stringify(p)}`);
      }
      const alive = r.players.filter((p) => p.alive);
      for (const p of alive) for (const q of alive)
        if (p.id < q.id && Math.abs(p.x - q.x) < BODY && Math.abs(p.y - q.y) < BODY)
          throw new Error(`seed ${seed} tick ${r.tick}: ${p.id} and ${q.id} overlap`);
      if (r.tick > SUDDEN_DEATH_START + 60 * TICKS_PER_SECOND) throw new Error(`seed ${seed} never ended`);
    }
  }
});
