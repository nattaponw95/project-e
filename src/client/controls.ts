import type { Dir, Input } from "../shared/game";

const KEYS: Record<string, Dir> = {
  ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
  KeyW: "up", KeyS: "down", KeyA: "left", KeyD: "right", // physical keys work with Thai layouts too
};

/** The grip follows any angle. The board only accepts four directions. */
export function joystickMotion(dx: number, dy: number, travel: number, previous: Dir | null) {
  const distance = Math.hypot(dx, dy);
  // A smaller threshold on the way back keeps a light push steady.
  if (distance < travel * (previous ? 0.12 : 0.2)) return { x: 0, y: 0, dir: null };

  const horizontal: Dir = dx < 0 ? "left" : "right";
  const vertical: Dir = dy < 0 ? "up" : "down";
  // Favour the current direction by about 6 degrees on either side of a diagonal.
  const xWeight = previous === horizontal ? 1.23 : 1;
  const yWeight = previous === vertical ? 1.23 : 1;
  const dir = Math.abs(dx) * xWeight > Math.abs(dy) * yWeight ? horizontal : vertical;
  const scale = Math.min(1, travel / distance);
  return { x: dx * scale, y: dy * scale, dir };
}

export function bindControls(stick: HTMLElement, bomb: HTMLButtonElement, send: (input: Input) => void) {
  const grip = stick.querySelector<HTMLElement>(".grip")!;
  const held = new Map<string, Dir>(); // newest direction wins, including on a tablet with a keyboard
  let enabled = false;
  let sent: Dir | null = null;
  let thumb: { id: number; x: number; y: number; travel: number } | null = null;
  let trigger: number | null = null;

  function update(place = false) {
    const dir = [...held.values()].at(-1) ?? null;
    if (dir === sent && !place) return;
    sent = dir;
    stick.dataset.dir = dir ?? "";
    send({ dir, bomb: place });
  }

  function steer(e: PointerEvent) {
    if (!thumb || e.pointerId !== thumb.id) return;
    const previous = held.get("stick") ?? null;
    const { x, y, dir } = joystickMotion(e.clientX - thumb.x, e.clientY - thumb.y, thumb.travel, previous);
    grip.style.transform = `translate(${x}px, ${y}px)`;
    if (dir === previous) return;
    held.delete("stick");
    if (dir) held.set("stick", dir);
    update();
  }

  function releaseStick() {
    thumb = null;
    stick.classList.remove("dragging");
    grip.style.removeProperty("transform");
    held.delete("stick");
  }

  stick.onpointerdown = (e) => {
    if (!enabled || e.button !== 0 || thumb) return;
    e.preventDefault();
    stick.setPointerCapture(e.pointerId);
    const r = stick.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const radius = grip.offsetWidth / 2;
    // Grab anywhere on the knob without a false start. A press on the rim moves immediately.
    const onGrip = Math.hypot(e.clientX - cx, e.clientY - cy) <= radius;
    thumb = {
      id: e.pointerId,
      x: onGrip ? e.clientX : cx,
      y: onGrip ? e.clientY : cy,
      travel: r.width * 0.40 - radius, // keep the highlighted edge visible at full tilt
    };
    stick.classList.add("dragging");
    steer(e);
  };
  stick.onpointermove = steer;
  stick.onpointerup = stick.onpointercancel = stick.onlostpointercapture = (e) => {
    if (e.pointerId !== thumb?.id) return;
    releaseStick();
    update();
  };

  bomb.onpointerdown = (e) => {
    if (!enabled || e.button !== 0 || trigger !== null) return;
    e.preventDefault();
    bomb.setPointerCapture(e.pointerId);
    trigger = e.pointerId;
    bomb.classList.add("pressed");
    update(true); // one placement per press, even while the other thumb is steering
  };
  bomb.onpointerup = bomb.onpointercancel = bomb.onlostpointercapture = (e) => {
    if (e.pointerId !== trigger) return;
    trigger = null;
    bomb.classList.remove("pressed");
  };
  bomb.onclick = (e) => {
    if (enabled && e.detail === 0) update(true); // keyboard / assistive activation without a pointer
  };
  stick.oncontextmenu = bomb.oncontextmenu = (e) => e.preventDefault();

  addEventListener("keydown", (e) => {
    if (!enabled || e.ctrlKey || e.metaKey || e.altKey) return;
    const dir = KEYS[e.code];
    if (!dir && e.code !== "Space") return;
    e.preventDefault();
    if (e.repeat) return;
    if (dir) held.set(e.code, dir);
    update(e.code === "Space");
  });
  addEventListener("keyup", (e) => {
    if (held.delete(e.code)) update();
  });

  function reset() {
    releaseStick();
    trigger = null;
    held.clear();
    bomb.classList.remove("pressed");
    update();
  }

  addEventListener("blur", reset);
  addEventListener("pagehide", reset);
  document.addEventListener("visibilitychange", () => { if (document.hidden) reset(); });
  matchMedia("(orientation: portrait)").addEventListener("change", reset);

  return (active: boolean) => {
    if (enabled === active) return;
    enabled = active;
    stick.inert = bomb.disabled = !active;
    if (!active) reset();
  };
}
