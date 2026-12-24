import {
  Cell, DELTA, DROP_RANGE, FLAME_TICKS, FUSE_TICKS, H, UNIT, W,
  blastTiles, canEnter, playerTile, tileAt,
  type Dir, type Input, type Player, type Round,
} from "./game";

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
  const left = new Map<number, { range: number; lands: number; explodes: number }>();
  for (const b of r.bombs) left.set(b.tile, { range: b.range, lands: 0, explodes: Math.min(b.fuse, at[b.tile]!) });
  for (const d of r.drops) {
    const lands = d.at - r.tick;
    left.set(d.tile, { range: DROP_RANGE, lands, explodes: lands + (r.flames[d.tile]! > lands ? 0 : FUSE_TICKS) });
  }
  // Soonest first, because a bomb caught in an earlier blast goes off with it.
  while (left.size) {
    let from = -1, time = Infinity;
    for (const [tile, b] of left) if (b.explodes < time) { from = tile; time = b.explodes; }
    const { range } = left.get(from)!;
    left.delete(from);
    for (const tile of blastTiles(r, from, range)) {
      at[tile] = Math.min(at[tile]!, time);
      const hit = left.get(tile);
      // A blast that dies out before the drop arrives cannot set it off.
      if (hit && time + FLAME_TICKS > hit.lands)
        hit.explodes = Math.min(hit.explodes, Math.max(hit.lands, time));
    }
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
      if (r.drops.some((d) => d.tile === next && (steps + 1) * ticksPerTile >= d.at - r.tick)) continue;
      // Slack, in tiles: the bot may start off centre, and has to be able to leave again.
      if ((steps + slack) * ticksPerTile >= deadly[next]!) continue;
      routes.set(next, { steps: steps + 1, first: first ?? dir });
    }
  }
  return routes;
}
