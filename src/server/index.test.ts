import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DROP_WARNING_TICKS, SUDDEN_DEATH_START, TICKS_PER_SECOND, type Round } from "../shared/game";
import type { RoomInfo, ServerMessage } from "../shared/protocol";
import { Room } from "./index";

vi.mock("cloudflare:workers", () => ({ DurableObject: class {} }));

let room: Room;
beforeEach(() => {
  vi.useFakeTimers();
  room = new Room({} as DurableObjectState, { ROOM: {} as DurableObjectNamespace<Room> });
  // Node's Response doesn't support the Workers WebSocket upgrade (status 101).
  vi.stubGlobal("Response", class {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function join(name: string) {
  let info: RoomInfo;
  let round: Round;
  const socket = Object.assign(new EventTarget(), {
    readyState: WebSocket.OPEN,
    accept() {},
    send(data: string) {
      const msg: ServerMessage = JSON.parse(data);
      if (msg.t === "room") info = msg;
      else round = msg.round;
    },
  });
  vi.stubGlobal("WebSocketPair", class { 0 = {}; 1 = socket; });
  await room.fetch(new Request(`https://game.test/ws/ABCDEF?name=${name}&token=player-${name}`));
  const send = (msg: unknown) => socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(msg) }));
  return {
    get info() { return info; },
    get round() { return round; },
    get players() { return round.players.map((p) => p.id); },
    bot: (seat: number, enabled: unknown) => send({ t: "bot", seat, enabled }),
    start: () => send({ t: "start" }),
    leave: () => socket.dispatchEvent(new Event("close")),
  };
}

it("starts a duel with only the selected bot and leaves the other seats empty", async () => {
  const host = await join("host");
  host.start();
  expect(host.info.inMatch).toBe(false);
  host.bot(3, true);
  host.bot(3, true);
  expect(host.info.members).toMatchObject([{ seat: 0, bot: false }, { seat: 3, bot: true }]);
  host.start();
  expect(host.players).toEqual([0, 3]);
  host.bot(3, false);
  host.bot(1, true);
  expect(host.info.members.map((m) => m.seat)).toEqual([0, 3]);
});

it("only lets the current host manage bots and protects human seats", async () => {
  const host = await join("host");
  host.bot(2, true);
  const guest = await join("guest");
  guest.bot(2, false);
  guest.bot(3, true);
  host.bot(1, false);
  host.bot(1, true);
  expect(guest.info.members).toMatchObject([{ seat: 0 }, { seat: 2, bot: true }, { seat: 1, bot: false }]);
  host.leave();
  expect(guest.info.host).toBe(1);
  guest.bot(2, false);
  guest.start();
  expect(guest.info.inMatch).toBe(false);
  guest.bot(0, true);
  guest.start();
  expect(guest.players).toEqual([0, 1]);
});

it("rejects invalid bot commands and supports friends and bots in the same match", async () => {
  const host = await join("host");
  await join("guest");
  for (const seat of [-1, 1.5, 4]) host.bot(seat, true);
  host.bot(2, "false");
  expect(host.info.members).toHaveLength(2);
  host.bot(3, true);
  host.bot(2, true);
  expect(new Set(host.info.members.map((m) => m.suit)).size).toBe(4);
  host.bot(2, false);
  host.start();
  expect(host.players).toEqual([0, 1, 3]);
});

it("sends the same sudden death warning and bomb to players and a late spectator", async () => {
  const host = await join("host"), guest = await join("guest");
  host.start();
  const tickMs = 1000 / TICKS_PER_SECOND;
  vi.advanceTimersByTime((SUDDEN_DEATH_START - host.round.tick - 1) * tickMs);
  expect(host.round.drops).toEqual([]);
  vi.advanceTimersByTime(tickMs);
  const [warning] = host.round.drops;
  expect(warning!.at).toBe(SUDDEN_DEATH_START + DROP_WARNING_TICKS);
  const spectator = await join("spectator");
  for (const client of [guest, spectator]) expect(client.round.drops).toEqual([warning]);
  vi.advanceTimersByTime(DROP_WARNING_TICKS * tickMs);
  for (const client of [host, guest, spectator]) {
    expect(client.round.tick).toBe(warning!.at);
    expect(client.round.bombs).toMatchObject([{ tile: warning!.tile, owner: null }]);
  }
});
