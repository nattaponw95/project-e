import type { Dir, Round } from "./game";
import type { Look } from "./looks";

// Connect to /ws/<CODE>?name=<nickname>&token=<token>, plus &character= and &suit= to ask for a look. The token is any random string the browser keeps:
// coming back with the same one during a match returns the player to their seat and score.

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;
/** No 0/O or 1/I, so a code can be read aloud. */
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ROOM_CODE = /^[A-HJ-NP-Z2-9]{6}$/;
export const newRoomCode = () =>
  [...crypto.getRandomValues(new Uint8Array(6))].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join("");

/** Send only when something changes: a held key is one message, not one per frame. */
export type ClientMessage =
  | { t: "start" }
  /** The host can add or remove a bot in a specific seat between matches. */
  | { t: "bot"; seat: number; enabled: boolean }
  /** Between matches only. A suit somebody else wears is ignored. */
  | ({ t: "look" } & Look)
  | { t: "input"; dir: Dir | null; bomb: boolean };

export interface RoomInfo {
  t: "room";
  /** Your seat. Matches Player.id in a round. */
  you: number;
  /** Seat of whoever may manage bots and start the match. */
  host: number;
  members: ({ seat: number; name: string; bot: boolean; connected: boolean; playing: boolean } & Look)[];
  inMatch: boolean;
  /** Rounds won, by seat. */
  wins: Record<number, number>;
  /** Name of whoever won the match just decided (they may have left since); null if nobody did. */
  champion: string | null;
}
export type ServerMessage = RoomInfo | { t: "round"; round: Round };

/** WebSocket close codes the client should explain to the player. */
export const Close = { BadRequest: 4000, Replaced: 4001, Idle: 4002, Full: 4003 } as const;
