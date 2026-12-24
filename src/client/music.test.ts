import { afterEach, expect, it, vi } from "vitest";
import { createMusic } from "./music";

afterEach(() => { vi.unstubAllGlobals(); });

function setup() {
  const fetchTrack = vi.fn(async () => new Response(new ArrayBuffer(0)));
  vi.stubGlobal("fetch", fetchTrack);
  const gain = { value: 1, cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn(), setTargetAtTime: vi.fn() };
  const ctx = {
    currentTime: 0,
    createGain: () => ({ gain, connect: vi.fn() }),
    decodeAudioData: vi.fn(async () => ({ duration: 60 })),
    createBufferSource: vi.fn(() => ({ loop: false, start: vi.fn(), stop: vi.fn(), connect: vi.fn() })),
  };
  const music = createMusic(ctx as unknown as AudioContext, {} as AudioNode);
  return { music, ctx, gain, fetchTrack };
}

it("uses one loop across the lobby and game, lowering it for announcements", async () => {
  const { music, ctx, gain, fetchTrack } = setup();
  await music.setScene(null);
  expect(fetchTrack).not.toHaveBeenCalled();
  await Promise.all([music.setScene("lobby"), music.setScene("game")]);
  const source = ctx.createBufferSource.mock.results[0]!.value;
  expect(source.loop).toBe(true);
  expect(fetchTrack).toHaveBeenCalledTimes(1);
  const game = gain.setTargetAtTime.mock.lastCall![0];
  music.lowerUntil(5);
  expect(gain.setTargetAtTime.mock.calls.at(-2)![0]).toBeLessThan(game);
  expect(gain.setTargetAtTime.mock.lastCall).toMatchObject([game, 5, expect.any(Number)]);
  await music.setScene("lobby");
  expect(gain.setTargetAtTime.mock.lastCall![0]).toBeGreaterThan(game);
  expect(ctx.createBufferSource).toHaveBeenCalledTimes(1);
});

it("stays silent if muted during download and resumes from the last audible position", async () => {
  const { music, ctx } = setup();
  const loading = music.setScene("lobby");
  await music.setScene(null);
  await loading;
  expect(ctx.createBufferSource).not.toHaveBeenCalled();
  ctx.currentTime = 10;
  await music.setScene("game");
  ctx.currentTime = 73;
  await music.setScene(null);
  expect(ctx.createBufferSource.mock.results[0]!.value.stop).toHaveBeenCalledOnce();
  ctx.currentTime = 100;
  await music.setScene("game");
  expect(ctx.createBufferSource.mock.results[1]!.value.start).toHaveBeenCalledWith(100, 3);
  expect(ctx.decodeAudioData).toHaveBeenCalledOnce();
});
