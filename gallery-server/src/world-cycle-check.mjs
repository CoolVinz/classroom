import assert from "node:assert/strict";
import test from "node:test";
import { activityBins, isSafeRespawn, safeActivityGround, WorldCycle } from "./world-cycle.mjs";
import { trainTrack } from "./train-layout.mjs";
import { studentSpaceCollision } from "./student-space.mjs";

function fixture(count = 12) {
  let id = 0;
  const view = { phase: "day", status: "off", revision: 0 };
  const targets = new Map();
  const world = new WorldCycle(view, targets, () => ({}), () => "id-" + ++id);
  const layout = { count, minZ: -1000, route: trainTrack(count), props: studentSpaceCollision(count) };
  world.bins = activityBins(layout);
  return { world, view, targets, layout };
}
const student = (x, z) => ({ role: "student", x, z, trainSeat: -1, protectedUntil: 0 });
const noop = () => {};
const ground = () => 0;

test("a solo teacher sees nearby previews until a student joins, including in a large gallery", () => {
  for (const [phase, kind, count, position] of [
    ["day", "cleanup", 0, [0, 0]], ["night", "zombie", 100, [30, -184]],
  ]) {
    const { world, view, targets, layout } = fixture(count);
    const teacher = { ...student(...position), role: "teacher" };
    const players = new Map([["teacher", teacher]]);
    world.command(phase, 1000);
    const tick = (now) => world.tick(now, players, layout, () => assert.fail("Preview attacked"), () => assert.fail("Preview awarded points"), ground);
    tick(1100);
    const [preview] = targets.values();
    assert.equal(preview.kind, kind);
    assert.ok(safeActivityGround(preview, layout));
    assert.ok(Math.hypot(preview.x - teacher.x, preview.z - teacher.z) <= 16);
    tick(1200);
    const y = kind === "zombie" ? 1.45 : 0.52;
    const from = { x: preview.x - 2, y, z: preview.z }, to = { x: preview.x + 2, y, z: preview.z };
    assert.equal(world.firstHit(from, to, view.roundId, "student", 1, 1200), null);
    assert.equal(world.firstHit(from, to, view.roundId, "teacher", 1, 1200, true)?.target, preview);
    if (kind === "cleanup") world.hit(preview, "teacher");
    assert.equal(world.command("pause", 1300), true);
    players.set("student", { ...student(0, 0), trainSeat: 0 });
    tick(1400);
    assert.equal(targets.size, 0);
    assert.equal(world.carrying.size, 0);
    assert.equal(world.command("resume", 1500), true);
    tick(3600);
    assert.equal(targets.size, 0);
    players.get("student").trainSeat = -1;
    tick(3700);
    const [active] = targets.values();
    assert.equal(active.kind, kind);
    assert.ok(Math.hypot(active.x, active.z) <= 16);
    assert.notEqual(active.id, preview.id);
  }
});

test("teachers lift, drop, deliver, and remove zombies in practice and live rounds", () => {
  for (const solo of [true, false]) {
    const { world, view, targets, layout } = fixture();
    const bin = world.bins[0];
    const teacher = { ...student(bin.x + 4, bin.z), role: "teacher" };
    const players = new Map([["teacher", teacher]]);
    if (!solo) players.set("student", student(0, 0));
    const tick = (now) => world.tick(now, players, layout, () => assert.fail("Zombie attacked"), () => assert.fail("Teacher awarded points"), ground);
    const add = (kind) => {
      const target = { id: kind, kind, x: teacher.x, z: teacher.z - 1, carrier: "" };
      targets.set(target.id, target);
      if (solo) world.previewTargets.add(target.id);
      return target;
    };
    const shoot = (target, y, now) => world.firstHit({ x: target.x - 1, y, z: target.z },
      { x: target.x + 1, y, z: target.z }, view.roundId, "teacher", 1, now, solo);
    world.command("day", 1000);
    world.spawnAt = Infinity;
    const litter = add("cleanup");
    assert.equal(shoot(litter, 0.52, 1100)?.target, litter);
    world.hit(litter, "teacher");
    assert.equal(shoot(litter, 0.52, 1101), null);
    tick(1200);
    assert.equal(litter.carrier, "teacher");
    assert.equal(world.drop("teacher"), true);
    assert.equal(litter.carrier, "");
    world.hit(litter, "teacher");
    world.command("pause", 1300);
    Object.assign(teacher, bin);
    tick(1400);
    assert.equal(targets.has(litter.id), true);
    world.command("resume", 1500);
    tick(1600);
    assert.equal(targets.has(litter.id), false);
    assert.equal(world.carrying.size, 0);
    assert.equal(world.previewTargets.size, 0);

    world.command("night", 2000);
    const zombie = add("zombie");
    assert.equal(shoot(zombie, 1.05, 2100)?.target, zombie);
    world.hit(zombie, "teacher");
    assert.equal(targets.has(zombie.id), false);
    assert.equal(world.previewTargets.size, 0);
  }
});

test("teacher overrides, pause and resume preserve time, and phase changes expire old targets", () => {
  const { world, view, targets, layout } = fixture();
  assert.equal(world.command("day", 1000), true);
  assert.equal(view.endsAt, 301_000);
  const day = view.roundId;
  assert.equal(world.command("pause", 21_000), true);
  assert.equal(view.remainingMs, 280_000);
  world.tick(900_000, new Map(), layout, noop, noop, ground);
  assert.equal(view.roundId, day);
  assert.equal(world.command("resume", 901_000), true);
  assert.equal(view.endsAt, 1_181_000);
  targets.set("litter", { id: "litter" });
  world.tick(view.endsAt, new Map(), layout, noop, noop, ground);
  assert.equal(view.phase, "night");
  assert.equal(targets.size, 0);
  assert.equal(world.active(day, 1_181_001), false);
  assert.equal(world.command("stop", 1_182_000), true);
  assert.equal(view.phase, "day");
  assert.equal(view.status, "off");
});

test("one student can levitate one item and only a bin delivery creates its reward", () => {
  const { world, view, targets, layout } = fixture();
  const bin = world.bins[0];
  const player = student(bin.x, bin.z);
  const players = new Map([["student", player], ["peer", student(20, -14)]]);
  world.command("day", 1000);
  const litter = { id: "paper", kind: "cleanup", x: bin.x + 3, z: bin.z, carrier: "" };
  targets.set(litter.id, litter);
  const from = { x: litter.x - 2, y: 0.52, z: litter.z }, to = { ...from, x: litter.x + 2 };
  assert.equal(world.firstHit(from, to, view.roundId, "student", 0.2, 1100), null); // A closer avatar hit wins.
  assert.equal(world.firstHit(from, to, view.roundId, "student", 1, 1100).target, litter);
  assert.equal(world.hit(litter, "student"), null);
  assert.equal(world.firstHit(from, to, view.roundId, "peer", 1, 1200), null);
  assert.equal(world.drop("peer"), false);
  assert.equal(world.drop("student"), true);
  world.hit(litter, "student");
  const rewards = [];
  world.spawnAt = Infinity;
  world.tick(1200, players, layout, noop, (...reward) => rewards.push(reward), ground);
  world.tick(1300, players, layout, noop, (...reward) => rewards.push(reward), ground);
  assert.deepEqual(rewards, [["student", { id: "paper", roundId: view.roundId, kind: "cleanup", points: 1, cap: 10 }]]);
});

test("zombies chase on foot while safe areas and train riders remain protected", () => {
  const { world, view, targets, layout } = fixture();
  world.command("night", 1000);
  world.spawnAt = Infinity;
  const zombie = { id: "zombie", kind: "zombie", x: -21, z: -17, rotation: 0, carrier: "" };
  targets.set(zombie.id, zombie);
  const players = new Map([["safe", student(0, 0)], ["passenger", { ...student(-21, -17), trainSeat: 0 }],
    ["victim", student(-21, -18)], ["teacher", { ...student(-21, -17), role: "teacher" }]]);
  const hit = [];
  world.tick(1100, players, layout, (id) => hit.push(id), noop, ground);
  assert.deepEqual(hit, ["victim"]);
  const result = world.hit(zombie, "student");
  assert.deepEqual(result, { id: "zombie", kind: "zombie", roundId: view.roundId, points: 1, cap: 10 });
  assert.equal(targets.size, 0);
  assert.equal(isSafeRespawn({ x: -8, z: 11 }), true);
  assert.ok(world.bins.every((bin) => safeActivityGround(bin, layout)));
});

test("50 synthetic players keep activity counts bounded along the gallery", (context) => {
  const { world, targets, layout } = fixture(100);
  const players = new Map(Array.from({ length: 50 }, (_, i) => ["student-" + i, student(i % 2 ? -21 : 21, -14 - Math.floor(i / 4) * 17)]));
  world.command("night", 1000);
  const durations = [];
  for (let now = 1_100; now < 175_000; now += 100) {
    const started = performance.now();
    world.tick(now, players, layout, noop, noop, ground);
    durations.push(performance.now() - started);
    assert.ok(targets.size <= 12);
  }
  assert.ok(targets.size > 0);
  durations.sort((a, b) => a - b);
  context.diagnostic("50-player night simulation p95 tick " + durations[Math.floor(durations.length * 0.95)].toFixed(3) + " ms");
  world.command("day", 180_000);
  for (let now = 180_100; now < 240_000; now += 100) world.tick(now, players, layout, noop, noop, ground);
  assert.ok(targets.size > 0 && targets.size <= 24);
});
