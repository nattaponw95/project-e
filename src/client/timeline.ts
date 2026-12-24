import { TICKS_PER_SECOND, type Round } from "../shared/game";

const TICK_MS = 1000 / TICKS_PER_SECOND;
/** How far behind the server we draw. On Cloudflare about 1% of updates came up to 90 ms late. */
export const DELAY_MS = 100;
/** Lets the clock estimate recover (10 ms per second) if the connection gets slower for good. */
const RELAX_MS = 0.5;

/** Turns 20 uneven updates per second into smooth movement by drawing slightly in the past. */
export class Timeline {
  private snaps: { round: Round; received: number }[] = [];
  private presented?: Round;
  /** Local time of tick 0, judged by the update that arrived fastest. */
  private zero = 0;

  push(round: Round, now: number) {
    const last = this.latest();
    const zero = now - round.tick * TICK_MS;
    if (!last || round.tick < last.tick) {
      this.snaps = []; // a new round
      this.presented = undefined;
      this.zero = zero;
    } else {
      this.zero = Math.min(zero, this.zero + RELAX_MS);
      if (round.tick === last.tick) this.snaps.pop(); // a disconnect can end a round without a new tick
    }
    this.snaps.push({ round, received: now });
    if (this.snaps.length > TICKS_PER_SECOND) this.snaps.shift();
  }

  latest() {
    return this.snaps.at(-1)?.round;
  }

  at(now: number, onTick?: (round: Round, previous?: Round) => void): Round | undefined {
    const tick = (now - DELAY_MS - this.zero) / TICK_MS;
    const i = Math.max(0, this.snaps.findLastIndex((s) => s.round.tick <= tick));
    const a = this.snaps[i]?.round, b = this.snaps[i + 1]?.round;
    // Present each tick once. Ignore stale effects on tab restore, but keep fresh ones
    // when the server jumps straight to sudden death after the last human dies.
    if (onTick && a && a !== this.presented) {
      for (let n = 0; n <= i; n++) {
        const { round, received } = this.snaps[n]!;
        if (this.presented && (round === this.presented || round.tick < this.presented.tick)) continue;
        if (now - received < DELAY_MS + 250) onTick(round, this.presented);
        this.presented = round;
      }
    }
    // The server stops ticking during the result banner. Finish the last blast locally.
    if (a?.over && tick > a.tick) {
      const elapsed = Math.floor(tick - a.tick);
      return { ...a, flames: a.flames.map((f) => Math.max(0, f - elapsed)) };
    }
    if (!a || !b) return a;
    const f = Math.max(0, (tick - a.tick) / (b.tick - a.tick));
    return {
      ...a,
      players: a.players.map((p, n) => {
        const q = b.players[n]!;
        return { ...p, x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f };
      }),
    };
  }
}
