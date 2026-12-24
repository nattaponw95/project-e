import { FLAME_TICKS, FUSE_TICKS, SUDDEN_DEATH_START, TICKS_PER_SECOND, playerTile, type Round } from "../shared/game";
import { createMusic, type MusicScene } from "./music";

/** Minimum time in seconds between repeats. Chain reactions and arena drops share a mix. */
const spacing = {
  place: 0.07, blast: 0.13, pickup: 0.08, tick: 0.4, click: 0.05,
  start: 0.5, danger: 1, out: 0.4, win: 0.5,
};
type Effect = keyof typeof spacing;
type Play = (effect: Effect, volume?: number, delay?: number) => void;

/** Use authoritative, uninterpolated ticks. Pressing the button doesn't guarantee placement. */
export function playRound(r: Round, prev: Round | undefined, you: number, play: Play) {
  if (!prev) {
    if (r.tick === 1 && !r.over) play("start");
    return; // don't replay the events on screen when joining mid-round
  }
  if (r.over && !prev.over && r.winner === you) play("win", 1, 0.32);
  if (r.tick === prev.tick) return; // a disconnect can decide the round on the same tick

  const blast = r.flames.includes(FLAME_TICKS);
  if (blast) play("blast", r.tick >= SUDDEN_DEATH_START ? 0.68 : 1);

  let placement = 0;
  for (const b of r.bombs) {
    // Arena bombs land after the normal fuse countdown for this tick.
    if (b.owner === null && b.fuse === FUSE_TICKS) placement = Math.max(placement, 0.22);
    if (b.owner !== null && b.fuse === FUSE_TICKS - 1) placement = Math.max(placement, b.owner === you ? 1 : 0.44);
    if (b.owner === you && b.fuse === TICKS_PER_SECOND && !r.over) play("tick");
  }
  if (placement && (!blast || placement === 1)) play("place", placement);

  let pickup = 0;
  for (const p of r.players) {
    if (!prev.players.some((q) => q.id === p.id && q.alive)) continue;
    const tile = playerTile(p);
    // Collection runs before fire. An item destroyed by an explosion elsewhere is silent.
    if (prev.items[tile] && !r.items[tile]) pickup = Math.max(pickup, p.id === you ? 1 : 0.36);
    if (!p.alive && p.id === you) play("out", 1, 0.16);
  }
  if (pickup) play("pickup", pickup);

  if (r.over) return;
  const left = SUDDEN_DEATH_START - r.tick;
  if (left > 0 && left <= 3 * TICKS_PER_SECOND && left % TICKS_PER_SECOND === 0) play("tick");
  if (prev.tick < SUDDEN_DEATH_START && left <= 0) play("danger");
}

export function setUpSound(button: HTMLButtonElement, musicButton: HTMLButtonElement) {
  const clips = new Map<Effect, AudioBuffer>();
  const active = new Set<AudioBufferSourceNode>();
  const last = new Map<Effect, { when: number; volume: number }>();
  let context: AudioContext | undefined;
  let mix: DynamicsCompressorNode;
  let muted = localStorage.getItem("muted") === "1";
  let musicOff = localStorage.getItem("musicOff") === "1";
  let scene: MusicScene = null;
  let music: ReturnType<typeof createMusic> | undefined;

  function showSetting() {
    button.setAttribute("aria-pressed", String(!muted));
    button.title = muted ? "เปิดเสียงเกม" : "ปิดเสียงทั้งหมด";
    musicButton.disabled = muted;
    musicButton.setAttribute("aria-pressed", String(!muted && !musicOff));
    musicButton.title = muted ? "เปิดเสียงเกมก่อน" : musicOff ? "เปิดเพลง" : "ปิดเพลง";
  }

  function syncMusic() {
    if (!context || !mix) return;
    music ??= createMusic(context, mix);
    void music.setScene(muted || musicOff || document.hidden ? null : scene).catch(() => {
      // A failed music download must leave the game and effects usable. Allow a manual retry.
      music = undefined;
      musicOff = true;
      showSetting();
      musicButton.title = "โหลดเพลงไม่สำเร็จ แตะเพื่อลองอีกครั้ง";
    });
  }

  async function load(ctx: AudioContext, effect: Effect) {
    const response = await fetch(new URL(`./sounds/${effect}.mp3`, import.meta.url));
    if (!response.ok) throw new Error(`Missing sound: ${effect}`);
    clips.set(effect, await ctx.decodeAudioData(await response.arrayBuffer()));
  }

  // Mobile browsers require a real gesture. Decode each short clip once per page.
  function unlock() {
    if (muted || button.disabled || context?.state === "running") return;
    try {
      if (!context) {
        context = new AudioContext();
        mix = context.createDynamicsCompressor();
        mix.threshold.value = -10;
        mix.knee.value = 8;
        mix.connect(context.destination);
        for (const name of Object.keys(spacing) as Effect[]) {
          void load(context, name).catch(() => console.warn("Could not load game sound", name));
        }
        syncMusic();
      }
      if (context.state !== "running") void context.resume().catch(() => {});
    } catch {
      button.disabled = true;
      button.setAttribute("aria-pressed", "false");
      button.title = "อุปกรณ์นี้เปิดเสียงไม่ได้";
      musicButton.disabled = true;
      musicButton.setAttribute("aria-pressed", "false");
    }
  }

  const play: Play = (name, volume = 1, delay = 0) => {
    const buffer = clips.get(name);
    if (muted || document.hidden || !buffer || context?.state !== "running") return;
    const when = context.currentTime + delay;
    // A quiet bot or arena cue should never suppress your own action on the next tick.
    const recent = last.get(name);
    if (recent && when - recent.when < spacing[name] && volume <= recent.volume) return;
    last.set(name, { when, volume });
    const source = context.createBufferSource();
    const gain = context.createGain();
    gain.gain.value = volume;
    source.buffer = buffer;
    source.connect(gain).connect(mix);
    active.add(source);
    source.onended = () => active.delete(source);
    source.start(when);
    if (name === "start" || name === "out" || name === "win" || name === "danger") {
      music?.lowerUntil(when + buffer.duration);
    }
  };

  function stop() {
    for (const source of active) source.stop();
    active.clear();
    last.clear();
  }

  showSetting();
  button.onclick = () => {
    muted = !muted;
    localStorage.setItem("muted", muted ? "1" : "0");
    showSetting();
    if (muted) stop();
    else { unlock(); play("click"); }
    syncMusic();
  };
  musicButton.onclick = () => {
    musicOff = !musicOff;
    localStorage.setItem("musicOff", musicOff ? "1" : "0");
    showSetting();
    syncMusic();
    play("click");
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    syncMusic();
  });
  for (const event of ["pointerdown", "touchend", "keydown", "click"]) {
    document.addEventListener(event, unlock, { capture: true, passive: true });
  }
  return { play, setScene(view: MusicScene) { scene = view; syncMusic(); } };
}
