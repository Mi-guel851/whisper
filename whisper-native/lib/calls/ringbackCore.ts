/** The caller's ringback plays once on a finite native player, not a JS loop. */
export type RingbackPlayer = {
  loop: boolean;
  volume: number;
  play: () => void;
  pause: () => void;
  seekTo: (seconds: number, toleranceBefore?: number, toleranceAfter?: number) => Promise<void>;
};

export function createRingbackController<T extends RingbackPlayer>(deps: {
  /** Duration of the bundled, repeated-cadence clip. */
  durationMs: number;
  configure: () => Promise<unknown>;
  create: () => T;
  waitForLoad: (player: T) => Promise<void>;
  release: (player: T) => void;
  onError: (error: unknown) => void;
  now?: () => number;
}) {
  let player: T | null = null;
  let started = false;
  let generation = 0;
  const now = deps.now ?? Date.now;

  const retire = (current: T) => {
    // expo-audio's remove() unregisters the player; it does not itself pause
    // the native player. Pause explicitly BEFORE unregistering, even when a
    // terminal event arrives during load or seeking.
    try { current.pause(); } catch {}
    deps.release(current);
  };

  return {
    start(deadlineAt: number): boolean {
      if (started) return true;
      if (!Number.isFinite(deadlineAt) || deadlineAt <= now()) return false;
      started = true;
      const run = ++generation;
      const currentRun = () => started && run === generation;
      const stillWithinDeadline = () => now() < deadlineAt;
      void (async () => {
        try {
          await deps.configure();
          if (!currentRun()) return;
          if (!stillWithinDeadline()) {
            started = false;
            return;
          }
          const next = deps.create();
          player = next;
          next.loop = false;
          next.volume = 1;
          await deps.waitForLoad(next);
          if (!currentRun() || player !== next) return;
          if (!stillWithinDeadline()) {
            player = null;
            started = false;
            retire(next);
            return;
          }

          // Loading can take part of the ring window. Seek into the finite
          // clip so its native end follows the original deadline rather than
          // beginning another complete 30-second period after a slow load.
          // If JS was suspended while seek was pending, catch up again rather
          // than playing from an old position. The clip's final two seconds
          // are silent; one second is a conservative maximum seek delay.
          for (let attempt = 0; attempt < 3; attempt++) {
            const seekStartedAt = now();
            const elapsed = Math.max(0, deps.durationMs - (deadlineAt - seekStartedAt));
            await next.seekTo(Math.min(elapsed, deps.durationMs) / 1000, 0, 0);
            if (!currentRun() || player !== next) return;
            if (!stillWithinDeadline()) {
              player = null;
              started = false;
              retire(next);
              return;
            }
            if (now() - seekStartedAt <= 1_000) break;
            if (attempt === 2) throw new Error("Ringback could not reach its deadline promptly.");
          }
          next.play();
        } catch (error) {
          // A stopped/replaced player was already retired by stop().
          if (run !== generation) return;
          const current = player;
          player = null;
          started = false;
          if (current) retire(current);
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
      if (current) retire(current);
    },
  };
}
