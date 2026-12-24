import { SQUEEZE_START, TICKS_PER_SECOND, WINS_NEEDED, type Dir, type Item } from "../shared/game";
import { CHARACTERS, SUITS, type Look } from "../shared/looks";
import { Close, MAX_PLAYERS, ROOM_CODE, newRoomCode, type ClientMessage, type RoomInfo, type ServerMessage } from "../shared/protocol";
import { ITEM_NAMES, draw, drawItem, drawPortrait, setUpCanvas, setUpPortrait, spritesReady } from "./render";
import { Timeline } from "./timeline";

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
const nameInput = $<HTMLInputElement>("name");
const linkInput = $<HTMLInputElement>("link");
const startButton = $<HTMLButtonElement>("start");
const ctx = setUpCanvas($<HTMLCanvasElement>("canvas"));

const MAX_RETRIES = 10;
const CLOSE_TEXT: Record<number, string> = {
  [Close.BadRequest]: "ใช้ชื่อนี้ไม่ได้ ลองชื่ออื่น",
  [Close.Replaced]: "ห้องนี้ถูกเปิดในแท็บหรือหน้าต่างอื่นแล้ว",
  [Close.Idle]: "ห้องถูกปิดเพราะไม่มีการแข่งเกิน 10 นาที กดเข้าห้องเพื่อเล่นต่อ",
  [Close.Full]: "ห้องเต็มแล้ว (4 คน)",
};
const KEYS: Record<string, Dir> = {
  ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
  KeyW: "up", KeyS: "down", KeyA: "left", KeyD: "right", // physical keys, so a Thai layout works too
};

const code = location.pathname.match(/^\/r\/([^/]+)\/?$/)?.[1]?.toUpperCase() ?? "";
let ws: WebSocket | null = null;
let info: RoomInfo | null = null;
let timeline = new Timeline();
let retries = 0;
/** Arrow keys being held, newest last. */
let held: string[] = [];
let sentDir: Dir | null = null;
/** By seat; kept after someone leaves, because the round on screen may still show them. */
const looks: Look[] = Array.from({ length: MAX_PLAYERS }, (_, seat) => ({ character: seat, suit: seat }));
const calm = matchMedia("(prefers-reduced-motion: reduce)");

function show(view: "home" | "join" | "lobby" | "game") {
  for (const id of ["home", "join", "lobby", "game"]) $(id).hidden = id !== view;
  $("front").hidden = view === "lobby" || view === "game";
  $(view === "game" ? "game" : "lobby").querySelector("aside")!.append($("help"));
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") {
  const e = document.createElement(tag);
  e.className = className;
  e.textContent = text; // names come from other people: never as HTML
  return e;
}

function setText(id: string, text: string) {
  if ($(id).textContent !== text) $(id).textContent = text;
}

/** Kept across tabs and restarts, so reopening the link mid-match gives the same seat back. */
function token() {
  const saved = localStorage.getItem("token") ?? crypto.randomUUID();
  localStorage.setItem("token", saved);
  return saved;
}

function send(msg: ClientMessage) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function connect() {
  const url = new URL(`/ws/${code}`, location.href);
  url.protocol = url.protocol.replace("http", "ws");
  const { character, suit } = localStorage; // the look picked last time, if any
  url.search = String(new URLSearchParams({ name: nameInput.value, token: token(), ...(character && { character }), ...(suit && { suit }) }));
  const socket = ws = new WebSocket(url);
  timeline = new Timeline();
  sentDir = null;

  socket.onmessage = (e) => {
    const msg: ServerMessage = JSON.parse(e.data);
    if (msg.t === "round") timeline.push(msg.round, performance.now());
    else {
      if (retries || !info) setText("notice", "");
      retries = 0;
      info = msg;
      if (!msg.inMatch) timeline = new Timeline(); // or the next match would open on the end of this one
      showRoom(msg);
      sendDir(); // a key may have been held while we were away
    }
  };
  socket.onclose = (e) => {
    const reason = CLOSE_TEXT[e.code];
    if (!reason && retries++ < MAX_RETRIES) {
      setText("notice", "การเชื่อมต่อหลุด กำลังต่อใหม่…");
      setTimeout(connect, 1000);
      return;
    }
    ws = info = null;
    retries = 0;
    setText("notice", reason ?? "เชื่อมต่อไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง");
    show("join");
  };
}

const nameOf = (room: RoomInfo, seat: number) => room.members.find((m) => m.seat === seat)?.name ?? `ผู้เล่น ${seat + 1}`;

const seats = Array.from({ length: MAX_PLAYERS }, () => {
  const li = el("li"), badge = el("span", "seat"), canvas = el("canvas"), name = el("span", "name"), tags = el("span", "tags");
  li.append(badge, canvas, name, tags);
  $("seats").append(li);
  return { li, badge, canvas, ctx: setUpPortrait(canvas), name, tags };
});

/** Radio buttons, so arrow keys and screen readers work. The server decides; its answer moves the mark. */
function choice(group: "character" | "suit", index: number, picture: HTMLElement, name: string) {
  const label = el("label"), input = el("input"), caption = el("span", "", name);
  Object.assign(input, { type: "radio", name: group });
  input.onchange = () => {
    if (!info) return;
    localStorage[group] = index;
    looks[info.you] = { ...looks[info.you]!, [group]: index }; // now, or a second quick pick would undo this one
    send({ t: "look", ...looks[info.you]! });
  };
  label.append(input, picture, caption);
  $(`${group}s`).append(label);
  return { input, label };
}
const characterChoices = CHARACTERS.map((name, i) => {
  const canvas = el("canvas");
  return { ...choice("character", i, canvas, name), ctx: setUpPortrait(canvas) };
});
const suitChoices = SUITS.map(({ name, color }, i) => {
  const swatch = el("span", "swatch");
  swatch.style.setProperty("--suit", color);
  return { ...choice("suit", i, swatch, name), swatch };
});

function showRoom(room: RoomInfo) {
  show(room.inMatch ? "game" : "lobby");
  for (const { seat, character, suit } of room.members) looks[seat] = { character, suit };
  const bySeat = [...room.members].sort((a, b) => a.seat - b.seat);
  const suitOf = (seat: number) => SUITS[looks[seat]!.suit]!.color;

  seats.forEach((s, seat) => {
    const m = bySeat.find((m) => m.seat === seat);
    s.li.classList.toggle("empty", !m);
    s.badge.hidden = s.canvas.hidden = !m;
    s.li.style.setProperty("--suit", m ? suitOf(seat) : "");
    s.badge.textContent = String(seat + 1);
    s.name.textContent = m?.name ?? "ที่ว่าง";
    s.tags.textContent = !m ? (room.members.length < 2 ? "บอทจะเล่นแทน" : "รอเพื่อน")
      : [seat === room.you && "คุณ", seat === room.host && "หัวหน้าห้อง"].filter(Boolean).join(" · ");
  });

  const mine = looks[room.you]!;
  characterChoices.forEach((c, i) => { c.input.checked = i === mine.character; });
  suitChoices.forEach((c, i) => {
    const wearer = room.members.find((m) => m.suit === i && m.seat !== room.you);
    c.input.checked = i === mine.suit;
    c.input.disabled = wearer !== undefined;
    c.swatch.textContent = wearer ? String(wearer.seat + 1) : "";
    c.label.title = wearer ? `${wearer.name} ใช้อยู่` : "";
  });

  $("scores").replaceChildren(...bySeat.map((m) => {
    const li = el("li", m.connected ? "" : "away"), badge = el("span", "seat", String(m.seat + 1));
    badge.style.setProperty("--suit", suitOf(m.seat));
    const tags = [m.seat === room.you && "คุณ", !m.connected && "หลุด", !m.playing && "ดูอยู่"].filter(Boolean);
    li.append(badge, el("span", m.seat === room.you ? "name you" : "name", m.name + (tags.length ? ` (${tags.join(", ")})` : "")));
    if (m.playing) {
      const won = room.wins[m.seat] ?? 0, pips = el("span", "wins");
      pips.role = "img";
      pips.ariaLabel = `ชนะ ${won} รอบ`;
      pips.append(...Array.from({ length: WINS_NEEDED }, (_, i) => el("i", i < won ? "won" : "")));
      li.append(pips);
    }
    return li;
  }));

  const isHost = room.you === room.host, alone = room.members.length < 2;
  startButton.hidden = !isHost;
  startButton.textContent = alone ? "เล่นกับบอท" : "เริ่มแมตช์";
  setText("champion", room.champion === null ? "" : `🏆 ${room.champion} ชนะแมตช์!`);
  setText("waiting", alone ? "ส่งลิงก์ให้เพื่อน หรือเล่นกับบอทไปก่อน"
    : isHost ? `อยู่ในห้อง ${room.members.length} คน พร้อมแล้วกดเริ่มได้เลย` : `รอ ${nameOf(room, room.host)} กดเริ่มแมตช์`);
  if (room.inMatch && document.activeElement instanceof HTMLElement) document.activeElement.blur(); // Space must not press buttons
}

function bannerText(room: RoomInfo) {
  const round = timeline.latest();
  if (!round?.over) return "";
  if (room.champion !== null) return `${room.champion} ชนะแมตช์!`;
  return round.winner === null ? "รอบนี้เสมอ" : `${nameOf(room, round.winner)} ชนะรอบนี้`;
}

function frame(now: number) {
  requestAnimationFrame(frame);
  if (!info) return;
  const { you } = info;
  if (!info.inMatch) {
    const mine = looks[you]!;
    seats.forEach((s, seat) => { if (!s.canvas.hidden) drawPortrait(s.ctx, looks[seat]!, seat === you && !calm.matches, now); });
    characterChoices.forEach((c, character) => drawPortrait(c.ctx, { character, suit: mine.suit }, false, now));
    return;
  }

  setText("banner", bannerText(info));
  const round = timeline.at(now);
  if (!round) return;
  draw(ctx, round, looks, you, now);
  const left = Math.ceil((SQUEEZE_START - round.tick) / TICKS_PER_SECOND);
  setText("timer", left > 0 ? `สนามบีบใน ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "สนามกำลังบีบ!");
  $("timer").classList.toggle("urgent", left <= 10);
  let note = "";
  if (!info.members.find((m) => m.seat === you)?.playing) note = "กำลังดูอยู่ คุณจะได้ลงเล่นแมตช์ถัดไป";
  else if (!round.over && !round.players.find((p) => p.id === you)?.alive) note = "คุณตายแล้ว รอรอบถัดไป";
  setText("note", note);
}

function sendDir(bomb = false) {
  const dir = KEYS[held.at(-1) ?? ""] ?? null;
  if (dir === sentDir && !bomb) return;
  sentDir = dir;
  send({ t: "input", dir, bomb });
}

addEventListener("keydown", (e) => {
  if (!info?.inMatch || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code !== "Space" && !KEYS[e.code]) return;
  e.preventDefault(); // no scrolling
  if (e.repeat) return;
  if (e.code !== "Space") held = [...held.filter((k) => k !== e.code), e.code];
  sendDir(e.code === "Space");
});
addEventListener("keyup", (e) => {
  held = held.filter((k) => k !== e.code);
  sendDir();
});
addEventListener("blur", () => { // no keyup arrives once the window loses focus
  held = [];
  sendDir();
});

$("create").onclick = () => location.assign(`/r/${newRoomCode()}`);
$<HTMLFormElement>("join").onsubmit = (e) => {
  e.preventDefault();
  if (ws || !nameInput.value.trim()) return;
  localStorage.setItem("name", nameInput.value);
  setText("notice", "กำลังเข้าห้อง…");
  connect();
};
startButton.onclick = () => send({ t: "start" });
$("copy").onclick = async () => {
  linkInput.select();
  await navigator.clipboard.writeText(linkInput.value);
  setText("copy", "คัดลอกแล้ว");
  setTimeout(() => setText("copy", "คัดลอกลิงก์"), 1500);
};

for (const [item, name] of Object.entries(ITEM_NAMES)) {
  const li = document.createElement("li"), icon = document.createElement("canvas");
  const iconCtx = setUpCanvas(icon, 1, 1);
  iconCtx.scale(0.8, 0.8); // items stand taller than their tile
  void spritesReady.then(() => drawItem(iconCtx, item as Item, 0.125, 0.25), () => {});
  li.append(icon, name);
  $("legend").append(li);
}

spritesReady.catch(() => setText("notice", "โหลดภาพในเกมไม่สำเร็จ ลองรีเฟรชหน้านี้"));

if (ROOM_CODE.test(code)) {
  setText("code", code);
  linkInput.value = `${location.origin}/r/${code}`;
  nameInput.value = localStorage.getItem("name") ?? "";
  show("join");
  nameInput.focus();
} else {
  if (location.pathname !== "/") setText("notice", "ลิงก์ห้องไม่ถูกต้อง สร้างห้องใหม่ได้เลย");
  show("home");
}
requestAnimationFrame(frame);
