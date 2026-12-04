export type Countdown = { durationMs: number; remainingMs: number; endsAt: number | null };

export function countdownRemaining(timer: Countdown, now: number) {
  return timer.endsAt === null ? timer.remainingMs : Math.max(0, timer.endsAt - now);
}

export function countdownLabel(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
  return minutes + ":" + (seconds % 60).toString().padStart(2, "0");
}
