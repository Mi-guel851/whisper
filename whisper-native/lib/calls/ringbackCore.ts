/** Injectable lifecycle for native-looping caller ringback. No JS cadence timer. */
export type LoopPlayer = { loop: boolean; volume: number; play: () => void };
export function createRingbackController<T extends LoopPlayer>(deps: {
  configure: () => Promise<unknown>;
  create: () => T;
  waitForLoad: (player: T) => Promise<void>;
  release: (player: T) => void;
  onError: (error: unknown) => void;
}) {
  let player: T | null = null;
  let started = false;
  let generation = 0;
  return {
    start(): boolean {
      if (started) return true;
      started = true;
      const run = ++generation;
      void (async () => {
        try {
          await deps.configure();
          if (!started || run !== generation) return;
          const next = deps.create();
          player = next;
          next.loop = true;
          next.volume = 1;
          await deps.waitForLoad(next);
          if (started && run === generation && player === next) next.play();
        } catch (error) {
          // A stopped/replaced player was already released by stop().
          if (run !== generation) return;
          const current = player;
          player = null;
          started = false;
          if (current) deps.release(current);
          deps.onError(error);
        }
      })();
      return true;
    },
    stop(): void {
      ++generation;
      started = false;
      const current = player;
      player = null;
      if (current) deps.release(current);
    },
  };
}
