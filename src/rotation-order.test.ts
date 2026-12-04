import { expect, test } from "bun:test";
import { rotationAssignments } from "./rotation-order";

test("every team visits each station and waits when stations are full", () => {
  const teams = ["A", "B", "C"];
  const stations = ["Solder", "Code"];
  const schedule = teams.map((_, round) => rotationAssignments(teams, stations, round));
  for (const round of schedule) expect(round.map(({ station }) => station).sort()).toEqual(["Code", "Solder", null]);
  for (let i = 0; i < teams.length; i++) {
    expect(schedule.map((round) => round[i].station).sort()).toEqual(["Code", "Solder", null]);
  }
  expect(rotationAssignments(["A"], ["Code", "Check"], 1)).toEqual([{ team: "A", station: "Check" }]);
});
