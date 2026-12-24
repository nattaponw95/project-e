import {
  Cell, DELTA, FUSE_TICKS, H, SQUEEZE_EVERY, SQUEEZE_ORDER, SQUEEZE_START, UNIT, W,
  blastTiles, canEnter, playerTile, tileAt,
  type Dir, type Input, type Player, type Round,
} from "./game";

/** Bots see falling walls this many ticks ahead. */
const SQUEEZE_WARNING = 60;
/** Chance per tick of dropping a bomb once in position, so bots hesitate like people do. */
const BOMB_CHANCE = 0.15;

/** What a bot does this tick: get out of danger, else bomb something, else walk to the next thing worth doing. */
export function botInput(r: Round, id: number, rng: () => number = Math.random): Input {
  const me = r.players.find((p) => p.id === id);
  if (!me?.alive) return { dir: null, bomb: false };
  const here = playerTile(me);
  // Already run from the bomb being set down.
  if (me.placing) r = { ...r, bombs: [...r.bombs, { tile: here, owner: id, range: me.range, fuse: FUSE_TICKS }] };
  const deadly = deadlyIn(r);

  if (deadly[here]! < Infinity) {
    const routes = explore(r, me, here, deadly, 1); // plan with time to spare, but run even when it is tight
    let best = here;
    for (const tile of routes.keys()) if (deadly[tile]! > deadly[best]!) best = tile; // nearest wins ties
    return { dir: routes.get(best)!.first, bomb: false };
  }

  const rivals = r.players.filter((p) => p.alive && p !== me).map(playerTile);
  /** How far off a tile's reward is; Infinity if bombing there would hit nothing. */
  const cost = (tile: number, steps: number) => {
    const blast = blastTiles(r, tile, me.range);
    if (r.items[tile] || blast.some((t) => rivals.includes(t))) return steps;
    if (!blast.some((t) => r.cells[t] === Cell.Block)) return Infinity;
    return W * H + steps + Math.min(...rivals.map((t) => distance(t, tile))); // last resort: dig towards someone
  };
  /** The way out after bombing from this tile, or undefined if there is none. */
  const escape = (tile: number) => {
    const after = { ...r, bombs: [...r.bombs, { tile, owner: id, range: me.range, fuse: FUSE_TICKS }] };
    const danger = deadlyIn(after);
    return [...explore(after, me, tile, danger)].find(([t]) => danger[t] === Infinity)?.[1];
  };

  if (r.bombs.filter((b) => b.owner === id).length < me.bombs && cost(here, 0) < Infinity && rng() < BOMB_CHANCE) {
    const out = escape(here);
    if (out) return { dir: out.first, bomb: true };
  }
  // Wait for blasts to pass rather than cut through: stepping in would only trigger the retreat above.
  const goal = [...explore(r, me, here, deadly.map((t) => (t < Infinity ? 0 : t)))]
    .map(([tile, { steps, first }]) => ({ tile, first, cost: cost(tile, steps) }))
    .filter((g) => g.cost < Infinity)
    .sort((a, b) => a.cost - b.cost)
    .find((g) => r.items[g.tile] || escape(g.tile));
  return { dir: goal?.first ?? null, bomb: false };
}

const distance = (a: number, b: number) =>
  Math.abs((a % W) - (b % W)) + Math.abs(Math.floor(a / W) - Math.floor(b / W));

/** Ticks until each tile kills whoever stands there; Infinity where nothing is coming. */
function deadlyIn(r: Round): number[] {
  const at = r.flames.map((f) => (f ? 0 : Infinity));
  SQUEEZE_ORDER.forEach((tile, i) => {
    const due = SQUEEZE_START + i * SQUEEZE_EVERY - r.tick;
    if (due > 0 && due <= SQUEEZE_WARNING) at[tile] = Math.min(at[tile]!, due);
  });
  // Soonest first, because a bomb caught in an earlier blast goes off with it.
  const left = [...r.bombs];
  const when = (b: Round["bombs"][number]) => Math.min(b.fuse, at[b.tile]!);
  while (left.length) {
    left.sort((a, b) => when(a) - when(b));
    const bomb = left.shift()!, time = when(bomb);
    for (const tile of blastTiles(r, bomb.tile, bomb.range)) at[tile] = Math.min(at[tile]!, time);
  }
  return at;
}

/** Every tile reachable without being caught on the way, nearest first, with the first step towards it. */
function explore(r: Round, me: Player, from: number, deadly: number[], slack = 2) {
  const ticksPerTile = UNIT / me.speed;
  const occupied = r.players.filter((p) => p.alive && p !== me).map(playerTile);
  const routes = new Map<number, { steps: number; first: Dir | null }>([[from, { steps: 0, first: null }]]);
  for (const [tile, { steps, first }] of routes) { // Map iteration also visits what is added below
    for (const [dir, [dx, dy]] of Object.entries(DELTA) as [Dir, readonly [number, number]][]) {
      const x = tile % W + dx, y = Math.floor(tile / W) + dy, next = tileAt(x, y);
      if (!canEnter(r, x, y) || routes.has(next) || occupied.includes(next)) continue;
      // Slack, in tiles: the bot may start off centre, and has to be able to leave again.
      if ((steps + slack) * ticksPerTile >= deadly[next]!) continue;
      routes.set(next, { steps: steps + 1, first: first ?? dir });
    }
  }
  return routes;
}
