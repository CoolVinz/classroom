import { expect, test } from "bun:test";
import { hasTwoDecimalPlaces, stepAssignmentScore, totalAssignmentScore } from "./assignment-score";

test("steps by a point while preserving typed decimals and respecting both limits", () => {
  expect(stepAssignmentScore(10, 10, -1)).toBe(9);
  expect(stepAssignmentScore(8.29, 10, -1)).toBe(7.29);
  expect(stepAssignmentScore(7.29, 10, 1)).toBe(8.29);
  expect(stepAssignmentScore(0.29, 10, -1)).toBe(0);
  expect(stepAssignmentScore(8.75, 9.29, 1)).toBe(9.29);
});

test("accepts hundredths and sums criteria without floating point drift", () => {
  expect(hasTwoDecimalPlaces(8.29)).toBe(true);
  expect(hasTwoDecimalPlaces(0)).toBe(true);
  expect(hasTwoDecimalPlaces(8.291)).toBe(false);
  expect(hasTwoDecimalPlaces(Number.NaN)).toBe(false);
  expect(totalAssignmentScore([0.1, 0.2])).toBe(0.3);
  expect(totalAssignmentScore([0, 4.3, 3.29])).toBe(7.59);
});
