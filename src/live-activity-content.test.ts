import { expect, test } from "bun:test";
import { chooseRaceWinner, chooseReactionWinner } from "./live-activity-content";
import { activityRaceFinishX, activityRaceSpawn, activityRaceStartX } from "../gallery-server/src/live-activity-layout.mjs";

test("reaction sprint selects the configured fastest or slowest valid response", () => {
  const responses = [
    { studentId: "early", reactionMs: 40, falseStart: true },
    { studentId: "fast", reactionMs: 210, falseStart: false },
    { studentId: "slow", reactionMs: 920, falseStart: false },
  ];
  expect(chooseReactionWinner(responses, "first")).toBe("fast");
  expect(chooseReactionWinner(responses, "last")).toBe("slow");
  expect(chooseReactionWinner([responses[0]], "last")).toBeNull();
});

test("reaction sprint chooses one student from a tied result", () => {
  const tied = ["student-a", "student-b"];
  const winner = chooseReactionWinner(tied.map((studentId) => ({ studentId, reactionMs: 500, falseStart: false })),
    "last", (students) => students[1]);
  expect(winner).toBe("student-b");
});

test("live race chooses the first or last server-recorded finisher and excludes false starts", () => {
  const finishers = [
    { studentId: "false", finishMs: 5, falseStart: true },
    { studentId: "first", finishMs: 2200, falseStart: false },
    { studentId: "last", finishMs: 4100, falseStart: false },
  ];
  expect(chooseRaceWinner(finishers, "first")).toBe("first");
  expect(chooseRaceWinner(finishers, "last")).toBe("last");
  expect(chooseRaceWinner([finishers[0]], "last")).toBeNull();
});

test("race lanes stay inside the visible start and finish lines", () => {
  const lanes = Array.from({ length: 50 }, (_value, seat) => activityRaceSpawn(seat));
  expect(activityRaceStartX).toBeGreaterThan(Math.max(...lanes.map(({ x }) => x)));
  expect(activityRaceFinishX).toBeLessThan(100);
  expect(Math.min(...lanes.map(({ y }) => y))).toBeGreaterThan(0);
  expect(Math.max(...lanes.map(({ y }) => y))).toBeLessThan(60);
});
