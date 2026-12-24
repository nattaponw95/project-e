import { Cell, FLAME_TICKS, H, PLACE_TICKS, UNIT, W, type Item, type Player, type Round } from "../shared/game";
import { SUITS, type Look } from "../shared/looks";

// Everything visual is in this file and style.css. The sprites are rendered by art/sprites.py.

const T = 48; // logical pixels per tile; the board has a one-tile border
const SCALE = 2; // backing pixels per logical pixel, so it stays sharp when enlarged
export const ITEM_NAMES: Record<Item, string> = { bomb: "ระเบิดเพิ่ม 1 ลูก", range: "ระเบิดไกลขึ้น", speed: "เดินเร็วขึ้น" };

const load = (url: URL) => Object.assign(new Image(), { src: url.href });
/** In the order of CHARACTERS. The second picture marks where the suit is. */
const CAST = [
  [load(new URL("./sprites/it.webp", import.meta.url)), load(new URL("./sprites/it-suit.webp", import.meta.url))],
  [load(new URL("./sprites/accountant.webp", import.meta.url)), load(new URL("./sprites/accountant-suit.webp", import.meta.url))],
  [load(new URL("./sprites/warehouse.webp", import.meta.url)), load(new URL("./sprites/warehouse-suit.webp", import.meta.url))],
  [load(new URL("./sprites/boss.webp", import.meta.url)), load(new URL("./sprites/boss-suit.webp", import.meta.url))],
] as const;
const FIELD = load(new URL("./sprites/field.webp", import.meta.url));
export const spritesReady = Promise.all([...CAST.flat(), FIELD].map((img) => img.decode()));

// Frame positions, as laid out in art/sprites.py.
const FRAME_W = 128, FRAME_H = 160;
const CARPET = 0, PARTITION = 2, CABINET = 3, CRATE = 4, BOMB = 5, FLAME = 10, FLAME_FRAMES = 4;
const ITEM_FRAME: Record<Item, number> = { bomb: 7, range: 8, speed: 9 };
const FACING_ROW = { down: 0, up: 1, left: 2, right: 3 } as const;
const WALK = 1, WALK_FRAMES = 6, PLACE = 7;
const ENDS_ROW = 4, DIE_FRAMES = 4, WIN = 4, WIN_FRAMES = 4;

const WALKS_PER_TILE = 0.75; // stride cycles
const DIE_FRAME_MS = 110;
const BODY_MS = 1200;

/** What the server does not say: when each player last moved and when they died. */
const seen = new Map<number, { x: number; y: number; movedAt: number; diedAt: number }>();

/** Character sheets in the colours in use. */
const dyed = new Map<string, HTMLCanvasElement>();

function sheet(look: Look): HTMLCanvasElement | null {
  const key = `${look.character}/${look.suit}`;
  const done = dyed.get(key);
  if (done) return done;
  const [img, mask] = CAST[look.character]!;
  if (!img.naturalWidth || !mask.naturalWidth) return null; // still loading
  if (dyed.size >= 16) dyed.clear(); // 4 MB each; at most 8 are on screen at once
  const canvas = Object.assign(document.createElement("canvas"), { width: img.naturalWidth, height: img.naturalHeight });
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(mask, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = SUITS[look.suit]!.color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const paint = Object.assign(document.createElement("canvas"), { width: canvas.width, height: canvas.height });
  paint.getContext("2d")!.drawImage(canvas, 0, 0);
  ctx.globalCompositeOperation = "copy";
  ctx.drawImage(img, 0, 0);
  ctx.globalCompositeOperation = "multiply"; // the suit is grey, so its shading survives
  ctx.drawImage(paint, 0, 0);
  dyed.set(key, canvas);
  return canvas;
}

export function setUpCanvas(canvas: HTMLCanvasElement, tilesWide = W + 2, tilesHigh = H + 2) {
  canvas.width = tilesWide * T * SCALE;
  canvas.height = tilesHigh * T * SCALE;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(SCALE, SCALE);
  return ctx;
}

/** Draws a frame with its ground point at (cx, cy); `foot` is how far that point is above the frame's bottom edge. */
function sprite(ctx: CanvasRenderingContext2D, img: HTMLImageElement | HTMLCanvasElement | null, col: number, row: number, cx: number, cy: number, foot: number) {
  if (!img || (img instanceof HTMLImageElement && !img.naturalWidth)) return; // still loading
  const w = FRAME_W / SCALE, h = FRAME_H / SCALE;
  ctx.drawImage(img, col * FRAME_W, row * FRAME_H, FRAME_W, FRAME_H, cx - w / 2, cy + foot - h, w, h);
}

const field = (ctx: CanvasRenderingContext2D, frame: number, x: number, y: number) =>
  sprite(ctx, FIELD, frame, 0, (x + 0.5) * T, (y + 0.5) * T, 30);

/** A canvas that fits one character. */
export const setUpPortrait = (canvas: HTMLCanvasElement) => setUpCanvas(canvas, FRAME_W / SCALE / T, FRAME_H / SCALE / T);

export function drawPortrait(ctx: CanvasRenderingContext2D, look: Look, walking: boolean, now: number) {
  ctx.clearRect(0, 0, FRAME_W, FRAME_H);
  ctx.fillStyle = "#1d1b2e40";
  ellipse(ctx, 32, 68, 17, 9);
  sprite(ctx, sheet(look), walking ? WALK + Math.floor(now / 90) % WALK_FRAMES : 0, FACING_ROW.down, 32, 68, 12);
}

/** `looks` is by seat. */
export function draw(ctx: CanvasRenderingContext2D, r: Round, looks: readonly Look[], you: number, now: number) {
  ctx.fillStyle = "#2b3046";
  ctx.fillRect(0, 0, (W + 2) * T, (H + 2) * T);
  ctx.save();
  ctx.translate(T, T);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) field(ctx, CARPET + (x + y) % 2, x, y);

  // Row by row from the back, so that whatever stands in front covers what is behind it.
  for (let y = -1; y <= H; y++) {
    for (let x = -1; x <= W; x++) {
      if (x < 0 || x === W || y < 0 || y === H) { field(ctx, PARTITION, x, y); continue; }
      const i = y * W + x, item = r.items[i], flame = r.flames[i]!;
      if (r.cells[i] === Cell.Wall) field(ctx, CABINET, x, y);
      if (r.cells[i] === Cell.Block) field(ctx, CRATE, x, y);
      if (item) drawItem(ctx, item, x, y);
      const bomb = r.bombs.find((b) => b.tile === i);
      if (bomb) field(ctx, BOMB + Math.floor(now / (bomb.fuse < 20 ? 60 : 150)) % 2, x, y); // rattles before it goes off
      if (flame) field(ctx, FLAME + Math.floor((1 - flame / FLAME_TICKS) * FLAME_FRAMES), x, y);
    }
    for (const p of r.players) if (Math.floor(p.y / UNIT) === y) drawPlayer(ctx, r, p, looks[p.id]!, p.id === you, now);
  }
  for (const p of r.players) if (p.alive) drawTag(ctx, p, looks[p.id]!, p.id === you);
  ctx.restore();
}

export function drawItem(ctx: CanvasRenderingContext2D, item: Item, x: number, y: number) {
  field(ctx, ITEM_FRAME[item], x, y - 0.08); // clear of the box in front
}

function drawPlayer(ctx: CanvasRenderingContext2D, r: Round, p: Player, look: Look, isYou: boolean, now: number) {
  const last = seen.get(p.id);
  const moved = last !== undefined && (last.x !== p.x || last.y !== p.y);
  const movedAt = moved ? now : last?.movedAt ?? -Infinity;
  // Someone first seen dead died before we were watching.
  const diedAt = p.alive ? Infinity : last ? Math.min(last.diedAt, now) : -Infinity;
  seen.set(p.id, { x: p.x, y: p.y, movedAt, diedAt });

  const cx = (p.x / UNIT + 0.5) * T, cy = (p.y / UNIT + 0.5) * T + 3;
  const show = (col: number, row: number) => sprite(ctx, sheet(look), col, row, cx, cy, 12);
  if (!p.alive) {
    const age = now - diedAt;
    const crushed = r.cells[Math.round(p.y / UNIT) * W + Math.round(p.x / UNIT)] === Cell.Wall;
    if (age < BODY_MS && !crushed) show(Math.min(DIE_FRAMES - 1, Math.floor(age / DIE_FRAME_MS)), ENDS_ROW);
    return;
  }

  ctx.fillStyle = "#14161f66";
  ellipse(ctx, cx, cy, 17, 10);
  if (isYou) {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 21, 13, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  const row = FACING_ROW[p.facing];
  if (r.over && r.winner === p.id) show(WIN + Math.floor(now / 120) % WIN_FRAMES, ENDS_ROW);
  else if (p.placing) show(PLACE + PLACE_TICKS - p.placing, row);
  // Tied to distance, not time, so feet do not skate. The grace period covers frames between two updates.
  else if (now - movedAt < 80) show(WALK + Math.floor((p.x + p.y) / UNIT * WALKS_PER_TILE * WALK_FRAMES) % WALK_FRAMES, row);
  else show(0, row);
}

/** The number means nobody has to tell colours or faces apart. */
function drawTag(ctx: CanvasRenderingContext2D, p: Player, look: Look, isYou: boolean) {
  const cx = (p.x / UNIT + 0.5) * T, cy = (p.y / UNIT + 0.5) * T - 57;
  ctx.fillStyle = isYou ? "#ffffff" : "#14161f";
  round(ctx, cx - 11, cy - 9, 22, 18, 7);
  ctx.fillStyle = SUITS[look.suit]!.color;
  round(ctx, cx - 9, cy - 7, 18, 14, 5);
  ctx.fillStyle = "#14161f";
  ctx.font = "600 13px Mitr, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(p.id + 1), cx, cy + 0.5);
}

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

function round(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}
