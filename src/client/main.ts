import { SQUEEZE_START, TICKS_PER_SECOND, type Dir, type Item } from "../shared/game";
import { Close, ROOM_CODE, newRoomCode, type ClientMessage, type RoomInfo, type ServerMessage } from "../shared/protocol";
import { ITEM_NAMES, SEAT_COLORS, draw, drawItem, setUpCanvas, spritesReady } from "./render";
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

function show(view: "home" | "join" | "room") {
  for (const id of ["home", "join", "room"]) $(id).hidden = id !== view;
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
  url.search = String(new URLSearchParams({ name: nameInput.value, token: token() }));
  const socket = ws = new WebSocket(url);
  timeline = new Timeline();
  sentDir = null;

  socket.onmessage = (e) => {
    const msg: ServerMessage = JSON.parse(e.data);
    if (msg.t === "round") timeline.push(msg.round, performance.now());
    else {
      if (!info) show("room");
      if (retries || !info) setText("notice", "");
      retries = 0;
      info = msg;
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

function showRoom(room: RoomInfo) {
  $("members").replaceChildren(...[...room.members].sort((a, b) => a.seat - b.seat).map((m) => {
    const li = document.createElement("li");
    li.classList.toggle("away", !m.connected);
    const part = (className: string, text: string) => {
      const span = document.createElement("span");
      span.className = className;
      span.textContent = text; // names come from other people: never as HTML
      li.append(span);
      return span;
    };
    part("seat", String(m.seat + 1)).style.background = SEAT_COLORS[m.seat]!;
    const tags = [m.seat === room.you && "คุณ", m.seat === room.host && "หัวหน้าห้อง", !m.connected && "หลุด"].filter(Boolean);
    part("name", m.name + (tags.length ? ` (${tags.join(", ")})` : ""));
    if (m.playing) part("wins", `ชนะ ${room.wins[m.seat] ?? 0}`);
    return li;
  }));

  const isHost = room.you === room.host;
  startButton.hidden = room.inMatch || !isHost;
  startButton.textContent = room.members.length < 2 ? "เล่นกับบอท" : "เริ่มแมตช์";
  if (room.inMatch && document.activeElement instanceof HTMLElement) document.activeElement.blur(); // Space must not press buttons
}

function bannerText(room: RoomInfo) {
  const champion = room.champion === null ? "" : `${room.champion} ชนะแมตช์!`;
  if (room.inMatch) {
    const round = timeline.latest();
    if (!round?.over) return "";
    return champion || (round.winner === null ? "รอบนี้เสมอ" : `${nameOf(room, round.winner)} ชนะรอบนี้`);
  }
  const waiting = room.members.length < 2 ? "ส่งลิงก์ให้เพื่อน หรือเล่นกับบอทไปก่อน"
    : room.you === room.host ? "พร้อมแล้ว กดเริ่มแมตช์ได้เลย"
    : `รอ ${nameOf(room, room.host)} กดเริ่มแมตช์`;
  return champion ? `${champion}\n${waiting}` : waiting;
}

function frame(now: number) {
  requestAnimationFrame(frame);
  if (!info) return;
  setText("banner", bannerText(info));
  $("banner").classList.toggle("result", info.inMatch); // leaves the winner in view
  const round = timeline.at(now);
  if (round) draw(ctx, round, info.you, now);

  let timer = "", note = "";
  if (info.inMatch && round) {
    const left = Math.ceil((SQUEEZE_START - round.tick) / TICKS_PER_SECOND);
    timer = left > 0 ? `สนามบีบใน ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "สนามกำลังบีบ!";
    const { you } = info;
    if (!info.members.find((m) => m.seat === you)?.playing) note = "กำลังดูอยู่ คุณจะได้ลงเล่นแมตช์ถัดไป";
    else if (!round.over && !round.players.find((p) => p.id === you)?.alive) note = "คุณตายแล้ว รอรอบถัดไป";
  }
  setText("timer", timer);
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
  setTimeout(() => setText("copy", "คัดลอก"), 1500);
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
