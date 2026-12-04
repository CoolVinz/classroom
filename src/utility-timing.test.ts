import { expect, test } from "bun:test";
import { countdownLabel, countdownRemaining } from "./utility-timing";

test("countdowns catch up after a hidden tab and stop at zero", () => {
  const timer = { durationMs: 60_000, remainingMs: 60_000, endsAt: 70_000 };
  expect(countdownLabel(countdownRemaining(timer, 43_750))).toBe("00:27");
  expect(countdownRemaining(timer, 80_000)).toBe(0);
  expect(countdownRemaining({ ...timer, remainingMs: 16_000, endsAt: null }, 80_000)).toBe(16_000);
});
