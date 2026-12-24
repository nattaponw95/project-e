import { DurableObject } from "cloudflare:workers";
import { botInput } from "../shared/bot";
import { SUDDEN_DEATH_START, TICKS_PER_SECOND, createRound, kill, scoreRound, step, type Input, type Round } from "../shared/game";
import { CHARACTERS, SUITS, firstFree, isIndexOf, type Look } from "../shared/looks";
import { Close, MAX_PLAYERS, MIN_PLAYERS, ROOM_CODE, type ClientMessage, type RoomInfo, type ServerMessage } from "../shared/protocol";

interface Env { ROOM: DurableObjectNamespace<Room> }

const TICK_MS = 1000 / TICKS_PER_SECOND;
const ROUND_PAUSE_MS = 3000;
const IDLE_MS = 10 * 60 * 1000;
const DIRS: unknown[] = ["up", "down", "left", "right", null];

interface Member extends Look {
  seat: number;
  name: string;
  token: string;
  /** Null for bots and for players disconnected mid-match. */
  ws: WebSocket | null;
  bot: boolean;
  input: Input;
}

interface Match {
  /** Seats that were there at the start. Anyone else watches until the next match. */
  playing: Set<number>;
  wins: Record<number, number>;
  round: Round;
  /** By name, because the winner may be gone by the time it is shown. */
  champion: string | null;
  sawInput: boolean;
}

/** One room. Everything lives in memory: an empty room has nothing worth keeping. */
export class Room extends DurableObject<Env> {
  /** In order of arrival; the first connected one is the host. */
  private members: Member[] = [];
  private match: Match | null = null;
  private champion: string | null = null;
  private timer: number | null = null;
  private nextTickAt = 0;

  override async fetch(req: Request) {
    const query = new URL(req.url).searchParams;
    const { 0: client, 1: server } = new WebSocketPair();
    // Not the hibernation API: it would drop the in-memory room. The idle timeout bounds the cost instead.
    server.accept();
    this.join(server, query);
    return new Response(null, { status: 101, webSocket: client });
  }

  private join(ws: WebSocket, query: URLSearchParams) {
    const token = query.get("token") ?? "";
    const name = [...(query.get("name") ?? "").trim()].slice(0, 16).join("");
    if (!name || !/^[\w-]{8,64}$/.test(token)) return ws.close(Close.BadRequest, "bad name or token");

    let member = this.members.find((m) => m.token === token);
    if (member) {
      const old = member.ws;
      Object.assign(member, { ws, name, input: { dir: null, bomb: false } });
      old?.close(Close.Replaced, "opened elsewhere");
    } else {
      const seat = [...Array(MAX_PLAYERS).keys()].find((s) => !this.members.some((m) => m.seat === s)) ?? this.dropBot();
      if (seat === undefined) return ws.close(Close.Full, "room is full");
      const wanted = { character: Number(query.get("character") ?? seat), suit: Number(query.get("suit") ?? seat) };
      member = {
        seat, name, token, ws, bot: false, input: { dir: null, bomb: false },
        character: firstFree(CHARACTERS, wanted.character, []),
        suit: firstFree(SUITS, wanted.suit, this.members.map((m) => m.suit)),
      };
      this.members.push(member);
      if (this.members.length === 1) this.after(IDLE_MS, () => this.closeIdle());
    }

    const joined = member;
    ws.addEventListener("message", (e) => { if (joined.ws === ws) this.receive(joined, e.data); });
    ws.addEventListener("close", () => this.leave(ws));
    ws.addEventListener("error", () => this.leave(ws));
    this.sendRoom();
    if (this.match) send(ws, { t: "round", round: this.match.round });
  }

  private leave(ws: WebSocket) {
    const member = this.members.find((m) => m.ws === ws);
    if (!member) return; // already replaced by a newer connection
    member.ws = null;
    member.input = { dir: null, bomb: false };
    this.members = this.members.filter((m) => m !== member);
    if (this.match?.playing.has(member.seat)) {
      kill(this.match.round, member.seat); // the next tick notices if that ended the round
      this.members.push(member); // to the back, so hosting passes to the next player for good
    }
    if (this.members.some((m) => m.ws)) return this.sendRoom();
    clearTimeout(this.timer);
    this.members = [];
    this.match = this.champion = null;
  }

  /** Frees a seat for a person, taking a bot that is already dead if there is one. */
  private dropBot() {
    const match = this.match;
    const bots = this.members.filter((m) => m.bot);
    const bot = bots.find((m) => !match?.round.players.find((p) => p.id === m.seat)?.alive) ?? bots[0];
    if (!match || !bot) return;
    kill(match.round, bot.seat);
    match.playing.delete(bot.seat);
    delete match.wins[bot.seat];
    this.members = this.members.filter((m) => m !== bot);
    return bot.seat;
  }

  private receive(member: Member, data: unknown) {
    if (typeof data !== "string" || data.length > 200) return;
    let msg: ClientMessage | null;
    try { msg = JSON.parse(data); } catch { return; }
    if (msg?.t === "start") this.start(member);
    if (msg?.t === "bot") this.setBot(member, msg.seat, msg.enabled);
    if (msg?.t === "look" && !this.match) {
      const { character, suit } = msg;
      if (isIndexOf(CHARACTERS, character)) member.character = character;
      if (isIndexOf(SUITS, suit) && !this.members.some((m) => m !== member && m.suit === suit)) member.suit = suit;
      this.sendRoom();
    }
    if (msg?.t === "input" && DIRS.includes(msg.dir)) {
      // A press must survive until the next tick even if a later message arrives first.
      member.input = { dir: msg.dir, bomb: member.input.bomb || msg.bomb === true };
      if (this.match?.playing.has(member.seat)) this.match.sawInput = true;
    }
  }

  private setBot(by: Member, seat: number, enabled: boolean) {
    if (this.match || by !== this.connected()[0]) return;
    if (!Number.isInteger(seat) || seat < 0 || seat >= MAX_PLAYERS || typeof enabled !== "boolean") return;
    const occupant = this.members.find((m) => m.seat === seat);
    if (enabled) {
      if (occupant) return;
      this.members.push({
        seat, name: `บอท ${seat + 1}`, token: "", ws: null, bot: true, input: { dir: null, bomb: false },
        character: firstFree(CHARACTERS, seat, this.members.map((m) => m.character)),
        suit: firstFree(SUITS, seat, this.members.map((m) => m.suit)),
      });
    } else {
      if (!occupant?.bot) return;
      this.members = this.members.filter((m) => m !== occupant);
    }
    this.sendRoom();
  }

  private start(by: Member) {
    if (this.match || by !== this.connected()[0] || this.members.length < MIN_PLAYERS) return;
    const seats = this.members.map((m) => m.seat);
    this.champion = null;
    this.match = { playing: new Set(seats), wins: {}, round: createRound(seats), champion: null, sawInput: true };
    this.startRound(this.match);
  }

  private startRound(match: Match) {
    const present = this.members.filter((m) => (m.ws || m.bot) && match.playing.has(m.seat));
    const seats = present.map((m) => m.seat).sort();
    if (match.champion !== null) return this.endMatch(match.champion);
    if (seats.length < MIN_PLAYERS) return this.endMatch(present[0]?.name ?? null);
    // Nobody touched a key all round: without this, abandoned tabs would draw for ever and eat the daily quota.
    if (!match.sawInput) return this.endMatch(null);

    match.round = createRound(seats);
    match.sawInput = false;
    for (const m of this.members) m.input.bomb = false;
    this.sendRoom();
    this.nextTickAt = Date.now();
    this.tick(match);
  }

  private tick(match: Match) {
    const { round } = match;
    for (const m of this.members) if (m.bot) m.input = botInput(round, m.seat);
    // Skip the wait for sudden death when only bots are still alive.
    if (round.tick < SUDDEN_DEATH_START && !this.members.some((m) => !m.bot && round.players.some((p) => p.id === m.seat && p.alive)))
      round.tick = SUDDEN_DEATH_START - 1;
    step(round, Object.fromEntries(this.members.map((m) => [m.seat, m.input])));
    for (const m of this.members) m.input.bomb = false;
    for (const m of this.connected()) send(m.ws, { t: "round", round: match.round });

    if (match.round.over) {
      const champion = scoreRound(match.wins, match.round);
      match.champion = this.members.find((m) => m.seat === champion)?.name ?? null;
      this.sendRoom();
      return this.after(ROUND_PAUSE_MS, () => this.startRound(match));
    }
    // Aim at absolute times: setInterval drifts by several ms per tick.
    this.nextTickAt = Math.max(this.nextTickAt + TICK_MS, Date.now());
    this.after(this.nextTickAt - Date.now(), () => this.tick(match));
  }

  private endMatch(champion: string | null) {
    this.match = null;
    this.champion = champion;
    this.members = this.members.filter((m) => m.bot || m.ws !== null);
    this.after(IDLE_MS, () => this.closeIdle());
    this.sendRoom();
  }

  private closeIdle() {
    const members = this.connected();
    this.members = [];
    this.champion = null;
    for (const m of members) m.ws.close(Close.Idle, "room was idle");
  }

  /** The room is only ever waiting for one thing: the next tick, the next round or the idle timeout. */
  private after(ms: number, fn: () => void) {
    clearTimeout(this.timer);
    this.timer = setTimeout(fn, ms);
  }

  private connected() {
    return this.members.filter((m): m is Member & { ws: WebSocket } => m.ws !== null);
  }

  private sendRoom() {
    const connected = this.connected();
    const info: Omit<RoomInfo, "you"> = {
      t: "room",
      host: connected[0]!.seat,
      members: this.members.map((m) => ({
        seat: m.seat, name: m.name, character: m.character, suit: m.suit, bot: m.bot,
        connected: m.ws !== null || m.bot, playing: this.match?.playing.has(m.seat) ?? false,
      })),
      inMatch: this.match !== null,
      wins: this.match?.wins ?? {},
      champion: this.match ? this.match.champion : this.champion,
    };
    for (const m of connected) send(m.ws, { ...info, you: m.seat });
  }
}

function send(ws: WebSocket, msg: ServerMessage) {
  // A socket can be closing before its close event reaches us; send() would throw.
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

export default {
  fetch(req, env) {
    const code = new URL(req.url).pathname.match(/^\/ws\/([^/]+)$/)?.[1];
    if (!code || !ROOM_CODE.test(code)) return new Response("not found", { status: 404 });
    if (req.headers.get("Upgrade") !== "websocket") return new Response("expected a WebSocket", { status: 426 });
    return env.ROOM.getByName(code).fetch(req);
  },
} satisfies ExportedHandler<Env>;
