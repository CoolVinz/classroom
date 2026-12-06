import { expect, test } from "bun:test";
import { prioritizeExhibits, type ExhibitCost } from "./gallery-model-budget";

test("keeps the 12 closest exhibits and applies different load and retain distances", () => {
  const candidates = Array.from({ length: 18 }, (_, i) => ({ id: String(i), distance: i + 10, resident: false })).reverse();
  expect([...prioritizeExhibits(candidates)]).toEqual(Array.from({ length: 12 }, (_, i) => String(i)));
  expect([...prioritizeExhibits([
    { id: "new", distance: 51, resident: false },
    { id: "near", distance: 51, resident: true },
    { id: "far", distance: 63, resident: true },
  ])]).toEqual(["near"]);
});

test("skips an exhibit with a known cost that exceeds any remaining budget", () => {
  const cost = (triangles: number, textureBytes: number, draws: number): ExhibitCost => ({ triangles, textureBytes, draws });
  expect([...prioritizeExhibits([
    { id: "near", distance: 1, resident: true, cost: cost(550_000, 80 * 1024 ** 2, 100) },
    { id: "triangles", distance: 2, resident: false, cost: cost(500_000, 0, 1) },
    { id: "textures", distance: 3, resident: false, cost: cost(10, 64 * 1024 ** 2, 1) },
    { id: "draws", distance: 4, resident: false, cost: cost(10, 0, 21) },
    { id: "fits", distance: 5, resident: false, cost: cost(10, 0, 20) },
  ])]).toEqual(["near", "fits"]);
});
