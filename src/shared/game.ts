// Game rules. No I/O and no clock: the server calls step() once per tick, so everything here is testable.

export const W = 13;
export const H = 11;
export const TICKS_PER_SECOND = 20;
/** Player positions are integers in units of 1/100 tile; a multiple of UNIT is a tile centre. */
export const UNIT = 100;
export const FUSE_TICKS = 3 * TICKS_PER_SECOND;
/** Setting a bomb down takes this long, standing still, so that others can see it happen. */
export const PLACE_TICKS = 2;
export const FLAME_TICKS = TICKS_PER_SECOND / 2;
export const SUDDEN_DEATH_START = 120 * TICKS_PER_SECOND;
export const DROP_WARNING_TICKS = 1.5 * TICKS_PER_SECOND;
/** Reach the far edge from any tile. The usual walls and boxes still stop the blast. */
export const DROP_RANGE = Math.max(W, H) - 1;
const MAX_DROPS_PER_SECOND = 5;
const MIN_DROP_INTERVAL = Math.ceil(TICKS_PER_SECOND / MAX_DROPS_PER_SECOND);
export const WINS_NEEDED = 3;

const START = { bombs: 1, range: 2, speed: 18 };
const MAX = { bombs: 8, range: 8, speed: 33 };
const SPEED_STEP = 3;
const BLOCK_CHANCE = 0.75;
const ITEM_CHANCE = 0.35;
/** How far off a lane a player may be (in units) and still be slid around the corner. */
const CORNER_ASSIST = 25;
/** Living players keep this far apart. Under one tile, so a near miss at a corner does not snag. */
export const BODY = 80;

export const Cell = { Empty: 0, Wall: 1, Block: 2 } as const;
export type Item = "bomb" | "range" | "speed";
export type Dir = "up" | "down" | "left" | "right";
export interface Input { dir: Dir | null; bomb: boolean }

export interface Player {
  /** Seat in the room, 0-3. Also decides colour. */
  id: number;
  x: number;
  y: number;
  facing: Dir;
  /** Ticks until the bomb being set down appears; 0 when not placing one. */
  placing: number;
  alive: boolean;
  bombs: number;
  range: number;
  speed: number;
}
/** A bomb dropped by the arena has no owner and uses nobody's capacity. */
export interface Bomb { tile: number; owner: number | null; range: number; fuse: number }

/** Plain JSON, so the server can send it as is. Tiles are indexed y * W + x. */
export interface Round {
  tick: number;
  cells: number[];
  items: (Item | null)[];
  /** Ticks of fire left on each tile. */
  flames: number[];
  players: Player[];
  bombs: Bomb[];
  /** Marked tiles and the exact round tick when each bomb will land. */
  drops: { tile: number; at: number }[];
  nextWarning: number;
  over: boolean;
  /** Set once over; null means a draw. */
  winner: number | null;
}

export const DELTA: Record<Dir, readonly [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const ITEMS: readonly Item[] = ["bomb", "range", "speed"];
// Opposite corners first, so two players start far apart.
const SPAWNS = [[0, 0], [W - 1, H - 1], [W - 1, 0], [0, H - 1]] as const;

export const tileAt = (x: number, y: number) => y * W + x;
export const playerTile = (p: Player) => tileAt(Math.round(p.x / UNIT), Math.round(p.y / UNIT));
const inside = (x: number, y: number) => x >= 0 && x < W && y >= 0 && y < H;
const isPillar = (x: number, y: number) => x % 2 === 1 && y % 2 === 1;

export function createRound(ids: readonly number[], rng: () => number = Math.random): Round {
  const cells = Array.from({ length: W * H }, (_, i) => {
    const x = i % W, y = Math.floor(i / W);
    if (isPillar(x, y)) return Cell.Wall;
    // The corner and its two neighbours stay clear: enough to drop a first bomb and step round the corner.
    if (SPAWNS.some(([sx, sy]) => Math.abs(x - sx) + Math.abs(y - sy) <= 1)) return Cell.Empty;
    return rng() < BLOCK_CHANCE ? Cell.Block : Cell.Empty;
  });
  return {
    tick: 0,
    cells,
    items: cells.map(() => null),
    flames: cells.map(() => 0),
    players: ids.map((id, i) => ({ id, x: SPAWNS[i]![0] * UNIT, y: SPAWNS[i]![1] * UNIT, facing: "down", placing: 0, alive: true, ...START })),
    bombs: [],
    drops: [],
    nextWarning: SUDDEN_DEATH_START,
    over: false,
    winner: null,
  };
}

/** Advances the round by one tick, in place. `inputs` is keyed by player id. */
export function step(r: Round, inputs: Readonly<Record<number, Input | undefined>>, rng: () => number = Math.random) {
  if (r.over) return;
  r.tick++;
  r.flames = r.flames.map((f) => Math.max(0, f - 1));

  // Alternate who moves first, or the lowest seat would win every race for a gap.
  for (const p of r.tick % 2 ? r.players : r.players.toReversed()) {
    const input = inputs[p.id];
    if (!p.alive) continue;
    if (p.placing) {
      if (--p.placing === 0) placeBomb(r, p);
    } else if (input?.bomb && canPlace(r, p)) p.placing = PLACE_TICKS;
    if (input?.dir && !p.placing) {
      p.facing = input.dir;
      move(r, p, input.dir);
    }
    pickUp(r, p);
  }

  for (const b of r.bombs) b.fuse--;
  // Land before resolving fire, so a new bomb can join a chain reaction immediately.
  while (r.drops.length && r.drops[0]!.at <= r.tick) {
    const { tile } = r.drops.shift()!;
    r.bombs.push({ tile, owner: null, range: DROP_RANGE, fuse: FUSE_TICKS });
  }
  explode(r, rng);

  for (const p of r.players) if (r.flames[playerTile(p)]) p.alive = false;
  finishIfDecided(r);
  if (!r.over && r.tick >= r.nextWarning) warnDrop(r, rng);
}

/** For a player who disconnects mid-round. */
export function kill(r: Round, id: number) {
  const p = r.players.find((p) => p.id === id);
  if (!p || r.over) return;
  p.alive = false;
  finishIfDecided(r);
}

/** Adds the round to the tally. Returns the match winner once someone has enough wins. */
export function scoreRound(wins: Record<number, number>, r: Round): number | null {
  if (r.winner === null) return null;
  wins[r.winner] = (wins[r.winner] ?? 0) + 1;
  return wins[r.winner]! >= WINS_NEEDED ? r.winner : null;
}

function finishIfDecided(r: Round) {
  const alive = r.players.filter((p) => p.alive);
  if (alive.length > 1) return;
  r.over = true;
  r.drops = [];
  r.winner = alive[0]?.id ?? null;
}

function canPlace(r: Round, p: Player) {
  // The marker reserves the spot for placement only. Anyone can walk through until the bomb lands.
  const tile = playerTile(p);
  return !r.drops.some((d) => d.tile === tile) && !r.bombs.some((b) => b.tile === tile)
    && r.bombs.filter((b) => b.owner === p.id).length < p.bombs;
}

function placeBomb(r: Round, p: Player) {
  // Checked again: two players can share a tile, and the other may have been quicker.
  if (canPlace(r, p)) r.bombs.push({ tile: playerTile(p), owner: p.id, range: p.range, fuse: FUSE_TICKS });
}

function pickUp(r: Round, p: Player) {
  const tile = playerTile(p);
  const item = r.items[tile];
  if (!item) return;
  r.items[tile] = null;
  if (item === "bomb") p.bombs = Math.min(MAX.bombs, p.bombs + 1);
  if (item === "range") p.range = Math.min(MAX.range, p.range + 1);
  if (item === "speed") p.speed = Math.min(MAX.speed, p.speed + SPEED_STEP);
}

/** Only entering a tile is checked, so a player can always walk off the bomb they are standing on. */
export const canEnter = (r: Round, x: number, y: number) =>
  inside(x, y) && r.cells[tileAt(x, y)] === Cell.Empty && !r.bombs.some((b) => b.tile === tileAt(x, y));

/** Moves up to `distance`, stopping at another player's body. Returns how far it got. */
function advance(r: Round, p: Player, axis: "x" | "y", sign: number, distance: number) {
  const other = axis === "x" ? "y" : "x";
  for (const q of r.players) {
    const gap = (q[axis] - p[axis]) * sign;
    // Only someone ahead blocks, so two players can always move apart.
    if (q !== p && q.alive && gap > 0 && Math.abs(q[other] - p[other]) < BODY)
      distance = Math.min(distance, Math.max(0, gap - BODY));
  }
  p[axis] += sign * distance;
  return distance;
}

/**
 * Pillars leave only straight lanes, so a player is always centred on at least one axis.
 * Turning therefore means sliding to the lane's centre first, then moving along it.
 */
function move(r: Round, p: Player, dir: Dir) {
  const [dx, dy] = DELTA[dir];
  const along = dx ? "x" : "y";
  const across = dx ? "y" : "x";
  const sign = dx + dy;

  for (let budget = p.speed; budget > 0;) {
    const tx = Math.round(p.x / UNIT), ty = Math.round(p.y / UNIT);
    const open = canEnter(r, tx + dx, ty + dy);
    const off = p[across] - (dx ? ty : tx) * UNIT;

    if (off) {
      const side = Math.sign(off);
      let target = p[across] - off;
      if (!open) {
        // Blocked straight ahead: go round the corner if the player is already leaning that way.
        const nx = tx + (dx ? 0 : side), ny = ty + (dx ? side : 0);
        if (Math.abs(off) < CORNER_ASSIST || !canEnter(r, nx, ny) || !canEnter(r, nx + dx, ny + dy)) return;
        target += side * UNIT;
      }
      const slide = Math.min(budget, Math.abs(target - p[across]));
      if (advance(r, p, across, Math.sign(target - p[across]), slide) < slide) return;
      budget -= slide;
      continue;
    }

    const past = (p[along] - (dx ? tx : ty) * UNIT) * sign; // how far beyond this tile's centre
    const room = open ? UNIT - past : -past;
    if (room <= 0) return;
    const go = Math.min(budget, room);
    if (advance(r, p, along, sign, go) < go) return;
    budget -= go;
  }
}

/** The tiles a bomb would set on fire: a cross that walls stop and that ends at the first block. */
export function blastTiles(r: Round, from: number, range: number) {
  const tiles = [from];
  const bx = from % W, by = Math.floor(from / W);
  for (const [dx, dy] of Object.values(DELTA)) {
    for (let n = 1; n <= range; n++) {
      const x = bx + dx * n, y = by + dy * n, tile = tileAt(x, y);
      if (!inside(x, y) || r.cells[tile] === Cell.Wall) break;
      tiles.push(tile);
      if (r.cells[tile] === Cell.Block) break;
    }
  }
  return tiles;
}

function explode(r: Round, rng: () => number) {
  // A bomb goes off when its fuse ends or when it sits in fire left by an earlier blast.
  const queue = r.bombs.filter((b) => b.fuse <= 0 || r.flames[b.tile]);
  if (!queue.length) return;
  const burning = new Set<number>();

  // Blocks are removed only afterwards, so bombs going off together all stop at the same block.
  for (const bomb of queue) {
    for (const tile of blastTiles(r, bomb.tile, bomb.range)) {
      burning.add(tile);
      const hit = r.bombs.find((b) => b.tile === tile);
      if (hit && !queue.includes(hit)) queue.push(hit); // for...of picks up what is pushed here
    }
  }

  r.bombs = r.bombs.filter((b) => !queue.includes(b));
  for (const tile of burning) {
    r.flames[tile] = FLAME_TICKS;
    const wasBlock = r.cells[tile] === Cell.Block;
    r.cells[tile] = Cell.Empty;
    r.items[tile] = wasBlock && rng() < ITEM_CHANCE ? ITEMS[Math.floor(rng() * ITEMS.length)]! : null;
  }
}

function warnDrop(r: Round, rng: () => number) {
  const reserved = new Set(r.bombs.map((b) => b.tile));
  for (const d of r.drops) reserved.add(d.tile);
  for (const p of r.players) if (p.alive && p.placing) reserved.add(playerTile(p));
  const tiles: number[] = [];
  r.cells.forEach((cell, tile) => {
    if (cell === Cell.Empty && !r.flames[tile] && !r.items[tile] && !reserved.has(tile)) tiles.push(tile);
  });
  if (!tiles.length) return; // try again next tick
  const tile = tiles[Math.floor(rng() * tiles.length)]!;
  r.drops.push({ tile, at: r.tick + DROP_WARNING_TICKS });
  // Start two seconds apart and shorten the gap by 0.1 s per second until the cap.
  const elapsed = r.tick - SUDDEN_DEATH_START;
  r.nextWarning = r.tick + Math.max(MIN_DROP_INTERVAL, 2 * TICKS_PER_SECOND - Math.floor(elapsed / 10));
}
