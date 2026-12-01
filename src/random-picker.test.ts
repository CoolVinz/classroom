import { expect, test } from "bun:test";
import { drawBatch, drawLimit, readDrawHistory, remainingDrawIds } from "./random-picker";

const roster = ["a", "b", "c", "d", "e", "f", "g"];

test("batch draws exclude previous entries and undo restores only the latest batch", () => {
  const first = drawBatch(roster, "entries", 3, 0);
  const remaining = remainingDrawIds(roster, [first]);
  const second = drawBatch(remaining, "entries", 4, 0);
  expect(new Set([...first.flat(), ...second.flat()]).size).toBe(7);
  expect(remainingDrawIds(roster, [first, second])).toEqual([]);
  expect(remainingDrawIds(roster, [first])).toEqual(remaining);
  expect(remainingDrawIds(roster, [])).toEqual(roster);
  for (const invalid of [0, -1, 1.7, NaN, 8]) expect(drawBatch(roster, "entries", invalid, 0)).toEqual([]);
});

test("sized teams leave other students available and allow a smaller final team", () => {
  const teams = drawBatch(roster, "sized", 2, 3);
  expect(teams.map((team) => team.length)).toEqual([3, 3]);
  const remaining = remainingDrawIds(roster, [teams]);
  expect(drawLimit(remaining.length, "sized", 3)).toBe(1);
  expect(drawBatch(remaining, "sized", 1, 3)).toEqual([remaining]);
  expect(drawBatch(remaining, "sized", 2, 3)).toEqual([]);
  expect(drawBatch(roster, "sized", 1, 0)).toEqual([]);
});

test("balanced temporary teams use all students remaining after a sized draw", () => {
  const first = drawBatch(roster, "sized", 1, 2);
  const remaining = remainingDrawIds(roster, [first]);
  const balanced = drawBatch(remaining, "balanced", 2, 0);
  expect(balanced.map((team) => team.length).sort()).toEqual([2, 3]);
  expect(balanced.flat().sort()).toEqual(remaining.sort());
});

test("restores separate pools and ignores malformed local history", () => {
  const key = "group:00000000-0000-0000-0000-000000000001";
  const history = { students: [[["a"]]], temporary: [[["b", "c"]]], [key]: [[["team-a"]]] };
  const restored = readDrawHistory(JSON.stringify(history));
  expect(restored).toEqual(history);
  expect(remainingDrawIds(roster, restored.students!)).toContain("b");
  expect(remainingDrawIds(roster, restored.temporary!)).toContain("a");
  expect(readDrawHistory('{"students":[["a"]],"temporary":[[["b"]]],"invalid":[]}')).toEqual({ temporary: [[["b"]]] });
  expect(readDrawHistory("broken")).toEqual({});
});
