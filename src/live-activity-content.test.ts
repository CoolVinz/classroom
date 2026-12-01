import { expect, test } from "bun:test";
import { chooseReactionWinner } from "./live-activity-content";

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
