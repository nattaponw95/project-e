import { Cell, DROP_WARNING_TICKS, FLAME_TICKS, H, TICKS_PER_SECOND, UNIT, W, playerTile, type Item, type Player, type Round } from "../shared/game";
import { SUITS, type Look } from "../shared/looks";

const T = 48; // logical pixels per tile; the board has a one-tile border
const SCALE = 2; // backing pixels per logical pixel, so it stays sharp when enlarged
export const ITEM_NAMES: Record<Item, string> = { bomb: "ระเบิดเพิ่ม 1 ลูก", range: "ระเบิดไกลขึ้น", speed: "เดินเร็วขึ้น" };

const load = (url: URL) => Object.assign(new Image(), { src: url.href });
/** In the order of CHARACTERS. The second picture marks where the suit is. */
const CAST = [
  [load(new URL("./sprites/comic/it.webp", import.meta.url)), load(new URL("./sprites/comic/it-suit.webp", import.meta.url))],
  [load(new URL("./sprites/comic/accountant.webp", import.meta.url)), load(new URL("./sprites/comic/accountant-suit.webp", import.meta.url))],
  [load(new URL("./sprites/comic/warehouse.webp", import.meta.url)), load(new URL("./sprites/comic/warehouse-suit.webp", import.meta.url))],
  [load(new URL("./sprites/comic/boss.webp", import.meta.url)), load(new URL("./sprites/comic/boss-suit.webp", import.meta.url))],
] as const;
const FIELD = load(new URL("./sprites/comic/field.webp", import.meta.url));
const ICONS = load(new URL("./sprites/comic/icons.webp", import.meta.url));
export const spritesReady = Promise.all([...CAST.flat(), FIELD, ICONS].map((img) => img.decode()));

// Two 4x4 atlases. Rows on the icons sheet are shared with the menus in style.css.
const CRATE = 0, LABEL = 1, FRAGILE = 2, CABINET = 3, NOTE = 4;
const PARTITION = 6, PLANT = 7, FILES = 8, FLAME = 9, FLAME_FRAMES = 4;
const SHINE = 13, DARK = 14, LIGHT = 15;
const RING_LEFT = 1, RING_RIGHT = 2, URGENT = 3;
const ITEM_FRAME: Record<Item, number> = { bomb: 4, range: 5, speed: 6 };

// The illustrated sheets and their suit masks are 4x4. Mirror the profile for right.
const POSE_SIZE = 192;
const PROFILE = { idle: 8, run: [9, 10, 11, 10], place: 12 };
const POSES = {
  down: { idle: 0, run: [1, 2], place: 3 },
  up: { idle: 4, run: [5, 6], place: 7 },
  left: PROFILE, right: PROFILE,
};
const STUN = 13, OUT = 14, WIN = 15;

const WALKS_PER_TILE = 0.75; // stride cycles
const STUN_MS = 280;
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
  if (dyed.size >= 16) dyed.clear(); // 2.25 MB each; at most 8 are on screen at once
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

function stamp(ctx: CanvasRenderingContext2D, atlas: HTMLImageElement, frame: number, cx: number, cy: number, w = T, h = w) {
  if (!atlas.naturalWidth) return;
  const s = atlas.naturalWidth / 4;
  ctx.drawImage(atlas, frame % 4 * s, Math.floor(frame / 4) * s, s, s, cx - w / 2, cy - h / 2, w, h);
}

function border(ctx: CanvasRenderingContext2D, x: number, y: number) {
  const side = x === -1 || x === W, end = y === -1 || y === H;
  const plant = (side && end) || (side && y === 5);
  const files = end && (x === 3 || x === W - 4);
  const h = plant && y >= 0 ? T + 5 : T;
  stamp(ctx, FIELD, plant ? PLANT : files ? FILES : PARTITION, (x + 0.5) * T, (y + 1) * T - h / 2, T + 1, h);
}

/** Cosmetic variations stay on the same squares, independent of the contents of a box. */
function obstacle(ctx: CanvasRenderingContext2D, cell: number, x: number, y: number) {
  const cx = (x + 0.5) * T, cy = (y + 0.5) * T;
  const variant = (17 * x + 31 * y + 13 * x * y) % 23;
  ctx.fillStyle = "#10204463";
  round(ctx, cx - 21, cy - 16, 42, 41, 5);
  if (cell === Cell.Block) {
    const box = variant < 3 ? LABEL : variant < 5 ? FRAGILE : CRATE;
    stamp(ctx, FIELD, box, cx, cy - 1, 46, 45);
  } else {
    stamp(ctx, FIELD, variant < 5 ? NOTE : CABINET, cx, cy - 2, 47, 49);
  }
}

function explosion(ctx: CanvasRenderingContext2D, ticks: number, x: number, y: number) {
  const frame = Math.floor((1 - ticks / FLAME_TICKS) * FLAME_FRAMES);
  // Mark the full dangerous area even as the last flame shrinks.
  ctx.fillStyle = "#ff431caa";
  round(ctx, x * T, y * T, T, T, 7);
  ctx.fillStyle = "#ffac22ad";
  round(ctx, x * T + 3, y * T + 3, T - 6, T - 6, 10);
  stamp(ctx, FIELD, FLAME + frame, (x + 0.5) * T, (y + 0.5) * T, frame === FLAME_FRAMES - 1 ? 39 : T);
}

function alarm(ctx: CanvasRenderingContext2D, fuse: number, x: number, y: number, now: number) {
  const cx = (x + 0.5) * T, cy = (y + 0.5) * T;
  const urgent = fuse <= TICKS_PER_SECOND;
  const frame = urgent ? URGENT : Math.floor(now / 150) % 2 ? RING_LEFT : RING_RIGHT;
  ctx.fillStyle = urgent ? "#ff411dbb" : "#b72b2755";
  ellipse(ctx, cx, cy + 8, 23, 15);
  stamp(ctx, ICONS, frame, cx + (urgent ? Math.sin(now / 35) * 1.5 : 0), cy - 2, urgent ? 46 : 42);
}

/** A quiet countdown on the floor. Leave the bright colours for live bombs and fire. */
function target(ctx: CanvasRenderingContext2D, cx: number, cy: number, ticks: number, occupied = false) {
  ctx.save();
  // Keep the countdown visible beside the player's feet on an occupied tile.
  ctx.translate(cx, occupied ? cy + 14 : cy);
  if (occupied) ctx.scale(0.7, 0.7);
  ctx.fillStyle = "#10233f9c";
  ellipse(ctx, 0, 0, 12.5, 12.5);
  ctx.strokeStyle = "#ffdf9eda";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(0, 0, 11, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * ticks / DROP_WARNING_TICKS);
  ctx.stroke();
  ctx.fillStyle = "#fff1ce";
  round(ctx, -1.7, -6.5, 3.4, 8, 1.7);
  ellipse(ctx, 0, 5, 1.8, 1.8);
  ctx.restore();
}

export function drawDropIcon(ctx: CanvasRenderingContext2D) {
  target(ctx, T / 2, T / 2, DROP_WARNING_TICKS);
}

/** Anchor the illustrated feet over the centre of the shadow. */
function character(ctx: CanvasRenderingContext2D, look: Look, pose: number, x: number, y: number, mirror = false, size = 60) {
  const img = sheet(look);
  if (!img) return;
  const s = POSE_SIZE;
  ctx.save();
  ctx.translate(x, y);
  if (mirror) ctx.scale(-1, 1);
  ctx.drawImage(img, pose % 4 * s, Math.floor(pose / 4) * s, s, s, -size / 2, 7 - size, size, size);
  ctx.restore();
}

function runPose(poses: number[], cycle: number) {
  return poses[Math.floor(cycle * poses.length) % poses.length]!;
}

// Two footfalls per stride. Keep the shadow on the ground.
const bounce = (cycle: number) => 2 * Math.abs(Math.sin(cycle * 2 * Math.PI));

/** A canvas that fits one character. */
export const setUpPortrait = (canvas: HTMLCanvasElement) => setUpCanvas(canvas, 64 / T, 80 / T);

export function drawPortrait(ctx: CanvasRenderingContext2D, look: Look, walking: boolean, now: number) {
  ctx.clearRect(0, 0, 64, 80);
  ctx.fillStyle = "#1d1b2e40";
  ellipse(ctx, 32, 68, 17, 9);
  const cycle = now / 520;
  const pose = walking ? runPose(POSES.down.run, cycle) : POSES.down.idle;
  character(ctx, look, pose, 32, walking ? 68 - bounce(cycle) : 68, false, 72);
}

/** Crop the standing pose to the face for the scoreboard. */
export function drawFace(canvas: HTMLCanvasElement, look: Look) {
  const img = sheet(look);
  if (!img) return;
  canvas.width = canvas.height = 96;
  canvas.getContext("2d")!.drawImage(img, 28, 0, 136, 136, 0, 0, 96, 96);
}

/** `looks` is by seat. */
export function draw(ctx: CanvasRenderingContext2D, r: Round, looks: readonly Look[], you: number, now: number) {
  ctx.fillStyle = "#2b3046";
  ctx.fillRect(0, 0, (W + 2) * T, (H + 2) * T);
  ctx.save();
  ctx.translate(T, T);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const floor = (x + y) % 2 ? DARK : (x + 2 * y) % 5 ? LIGHT : SHINE;
    stamp(ctx, FIELD, floor, (x + 0.5) * T, (y + 0.5) * T);
  }

  // Row by row from the back, so that whatever stands in front covers what is behind it.
  for (let y = -1; y <= H; y++) {
    for (let x = -1; x <= W; x++) {
      if (x < 0 || x === W || y < 0 || y === H) { border(ctx, x, y); continue; }
      const i = y * W + x, item = r.items[i], flame = r.flames[i]!;
      if (r.cells[i] !== Cell.Empty) { obstacle(ctx, r.cells[i]!, x, y); continue; }
      if (flame) { explosion(ctx, flame, x, y); continue; }
      if (item) drawItem(ctx, item, x, y);
      const bomb = r.bombs.find((b) => b.tile === i);
      if (bomb) alarm(ctx, bomb.fuse, x, y, now);
    }
    for (const p of r.players) if (Math.floor(p.y / UNIT) === y) drawPlayer(ctx, r, p, looks[p.id]!, p.id === you, now);
  }
  for (const { tile, at } of r.drops) {
    const occupied = r.players.some((p) => p.alive && playerTile(p) === tile);
    target(ctx, (tile % W + 0.5) * T, (Math.floor(tile / W) + 0.5) * T, at - r.tick, occupied);
  }
  for (const p of r.players) if (p.alive) drawTag(ctx, p, looks[p.id]!, p.id === you);
  ctx.restore();
}

export function drawItem(ctx: CanvasRenderingContext2D, item: Item, x: number, y: number) {
  stamp(ctx, ICONS, ITEM_FRAME[item], (x + 0.5) * T, (y + 0.5) * T, 39);
}

function drawPlayer(ctx: CanvasRenderingContext2D, r: Round, p: Player, look: Look, isYou: boolean, now: number) {
  const last = seen.get(p.id);
  const moved = last !== undefined && (last.x !== p.x || last.y !== p.y);
  const movedAt = moved ? now : last?.movedAt ?? -Infinity;
  // Someone first seen dead died before we were watching.
  const diedAt = p.alive ? Infinity : last ? Math.min(last.diedAt, now) : -Infinity;
  seen.set(p.id, { x: p.x, y: p.y, movedAt, diedAt });

  const cx = (p.x / UNIT + 0.5) * T, cy = (p.y / UNIT + 0.5) * T + 3;
  if (!p.alive) {
    const age = now - diedAt;
    if (age >= BODY_MS) return;
    if (age < STUN_MS) character(ctx, look, STUN, cx, cy - 9 * Math.sin(Math.PI * age / STUN_MS));
    else character(ctx, look, OUT, cx, cy);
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
  if (r.over && r.winner === p.id) {
    const jump = 7 * Math.abs(Math.sin(now * Math.PI / 460));
    character(ctx, look, WIN, cx, cy - jump, false, 54);
    return;
  }
  const poses = POSES[p.facing], mirror = p.facing === "right";
  // Tied to distance, not time, so feet do not skate. The grace period covers frames between two updates.
  if (p.placing) character(ctx, look, poses.place, cx, cy, mirror);
  else if (now - movedAt < 80) {
    const cycle = (p.x + p.y) / UNIT * WALKS_PER_TILE;
    character(ctx, look, runPose(poses.run, cycle), cx, cy - bounce(cycle), mirror);
  } else character(ctx, look, poses.idle, cx, cy, mirror);
}

/** The number means nobody has to tell colours or faces apart. */
function drawTag(ctx: CanvasRenderingContext2D, p: Player, look: Look, isYou: boolean) {
  const cx = (p.x / UNIT + 0.5) * T, cy = (p.y / UNIT + 0.5) * T - 60;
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
