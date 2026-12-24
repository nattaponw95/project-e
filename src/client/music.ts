export type MusicScene = "lobby" | "game" | null;

/** One looping track for the whole room. Scene changes adjust the level without restarting it. */
export function createMusic(ctx: AudioContext, output: AudioNode) {
  const gain = ctx.createGain();
  gain.gain.value = 0;
  gain.connect(output);
  let track: Promise<AudioBuffer> | undefined;
  let source: AudioBufferSourceNode | undefined;
  let offset = 0, started = 0, level = 0;

  async function load() {
    const response = await fetch(new URL("./music/overtime.mp3", import.meta.url));
    if (!response.ok) throw new Error("Missing background music");
    return ctx.decodeAudioData(await response.arrayBuffer());
  }

  async function setScene(scene: MusicScene) {
    const volume = scene === "lobby" ? 0.48 : scene === "game" ? 0.32 : 0;
    if (level === volume) return;
    level = volume;
    if (!level) {
      if (source) {
        offset = (offset + ctx.currentTime - started) % source.buffer!.duration;
        source.stop();
        source = undefined;
      }
      return;
    }

    if (!source) {
      // Muting, switching tabs or starting a match may happen during the first download.
      track ??= load();
      const buffer = await track;
      if (!level || source) return;
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(gain);
      started = ctx.currentTime;
      gain.gain.cancelScheduledValues(started);
      gain.gain.setValueAtTime(0, started);
      source.start(started, offset);
    } else {
      gain.gain.cancelScheduledValues(ctx.currentTime);
    }
    gain.gain.setTargetAtTime(level, ctx.currentTime, 0.14);
  }

  function lowerUntil(time: number) {
    if (!source) return;
    gain.gain.cancelScheduledValues(ctx.currentTime);
    gain.gain.setTargetAtTime(level * 0.3, ctx.currentTime, 0.035);
    gain.gain.setTargetAtTime(level, time, 0.18);
  }

  return { setScene, lowerUntil };
}
