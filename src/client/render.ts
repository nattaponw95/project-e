import { Cell, FLAME_TICKS, H, UNIT, W, type Item, type Player, type Round } from "../shared/game";

// Placeholder shapes until there is a theme. Everything visual is in this file and style.css.

const T = 48; // logical pixels per tile; the board has a one-tile border
const SCALE = 2; // backing pixels per logical pixel, so it stays sharp when enlarged
export const SEAT_COLORS = ["#5cb3ff", "#ffa94d", "#51d88a", "#ff7ac6"] as const;
export const ITEM_NAMES: Record<Item, string> = { bomb: "ระเบิดเพิ่ม 1 ลูก", range: "ระเบิดไกลขึ้น", speed: "เดินเร็วขึ้น" };

export function setUpCanvas(canvas: HTMLCanvasElement, tilesWide = W + 2, tilesHigh = H + 2) {
  canvas.width = tilesWide * T * SCALE;
  canvas.height = tilesHigh * T * SCALE;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(SCALE, SCALE);
  return ctx;
}

export function draw(ctx: CanvasRenderingContext2D, r: Round, you: number, now: number) {
  ctx.fillStyle = "#2b3046";
  ctx.fillRect(0, 0, (W + 2) * T, (H + 2) * T);
  ctx.save();
  ctx.translate(T, T);
  r.cells.forEach((cell, i) => {
    const x = (i % W) * T, y = Math.floor(i / W) * T;
    ctx.fillStyle = (i % W + Math.floor(i / W)) % 2 ? "#3a5a52" : "#40635a";
    ctx.fillRect(x, y, T, T);
    if (cell === Cell.Wall) box(ctx, x, y, "#5a6280", "#7a83a6");
    if (cell === Cell.Block) box(ctx, x, y, "#a8794f", "#c99a6b");
    const item = r.items[i];
    if (item) drawItem(ctx, item, x, y);
  });
  for (const b of r.bombs) drawBomb(ctx, (b.tile % W + 0.5) * T, (Math.floor(b.tile / W) + 0.5) * T, now);
  r.flames.forEach((ticks, i) => { if (ticks) drawFlame(ctx, (i % W) * T, Math.floor(i / W) * T, ticks); });
  // You last, so you are never hidden under someone else.
  for (const p of [...r.players].sort((a, b) => Number(a.id === you) - Number(b.id === you)))
    if (p.alive) drawPlayer(ctx, p, p.id === you);
  ctx.restore();
}

export function drawItem(ctx: CanvasRenderingContext2D, item: Item, x: number, y: number) {
  ctx.fillStyle = "#f4f1de";
  round(ctx, x + 7, y + 7, T - 14, T - 14, 8);
  const cx = x + T / 2, cy = y + T / 2;
  ctx.fillStyle = "#22263a";
  if (item === "bomb") circle(ctx, cx, cy, 10);
  if (item === "range") {
    ctx.fillStyle = "#e4572e";
    ctx.fillRect(cx - 12, cy - 4, 24, 8);
    ctx.fillRect(cx - 4, cy - 12, 8, 24);
  }
  if (item === "speed") {
    ctx.strokeStyle = "#2a7de1";
    ctx.lineWidth = 5;
    ctx.beginPath();
    for (const dx of [-8, 2]) { ctx.moveTo(cx + dx, cy - 9); ctx.lineTo(cx + dx + 8, cy); ctx.lineTo(cx + dx, cy + 9); }
    ctx.stroke();
  }
}

function drawBomb(ctx: CanvasRenderingContext2D, cx: number, cy: number, now: number) {
  ctx.fillStyle = "#171923";
  circle(ctx, cx, cy, 16 + Math.sin(now / 110) * 2);
  ctx.fillStyle = "#ffffff55";
  circle(ctx, cx - 5, cy - 6, 4);
  ctx.fillStyle = "#ffd166";
  circle(ctx, cx + 10, cy - 14, 4);
}

function drawFlame(ctx: CanvasRenderingContext2D, x: number, y: number, ticks: number) {
  const inset = 2 + (1 - ticks / FLAME_TICKS) * 8;
  ctx.fillStyle = "#ff7b2e";
  round(ctx, x + inset, y + inset, T - inset * 2, T - inset * 2, 10);
  ctx.fillStyle = "#ffe08a";
  round(ctx, x + inset + 9, y + inset + 9, T - inset * 2 - 18, T - inset * 2 - 18, 6);
}

function drawPlayer(ctx: CanvasRenderingContext2D, p: Player, isYou: boolean) {
  const cx = (p.x / UNIT + 0.5) * T, cy = (p.y / UNIT + 0.5) * T;
  if (isYou) {
    ctx.fillStyle = "#ffffff";
    round(ctx, cx - 21, cy - 21, 42, 42, 14);
  }
  ctx.fillStyle = "#14161f";
  round(ctx, cx - 18, cy - 18, 36, 36, 12);
  ctx.fillStyle = SEAT_COLORS[p.id]!;
  round(ctx, cx - 16, cy - 16, 32, 32, 10);
  ctx.fillStyle = "#14161f"; // the number means nobody has to tell colours apart
  ctx.font = "bold 20px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(p.id + 1), cx, cy + 1);
}

function box(ctx: CanvasRenderingContext2D, x: number, y: number, side: string, top: string) {
  ctx.fillStyle = side;
  round(ctx, x + 1, y + 1, T - 2, T - 2, 6);
  ctx.fillStyle = top;
  round(ctx, x + 4, y + 3, T - 8, T - 13, 5);
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function round(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}
