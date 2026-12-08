import { randomUUID } from "node:crypto";
import { playerHitFraction, segmentHitFraction } from "./combat.mjs";
import { blockingProp } from "./student-space.mjs";
import { blockPosition, GALLERY_COLUMNS, ROW_SPACING } from "./train-layout.mjs";
import { depot, portal, shop } from "./world-places.mjs";
import { vehicleRespawn } from "./vehicles.mjs";
import { jailCell, jailGate } from "./patrol.mjs";

export const defaultCycleSettings = Object.freeze({
  daySeconds: 300, nightSeconds: 180, cleanupPoints: 1, zombiePoints: 1, cleanupCap: 10, zombieCap: 10,
});

const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const onFoot = (player) => Boolean(player && !player.knocked && !player.jailedUntil && !player.vehicleId && player.trainSeat < 0);
const walking = (player) => player?.role === "student" && onFoot(player);
const nearbyOffsets = [9, 12, 16].flatMap((radius) =>
  [0, -1, 1, -2, 2, -3, 3, -4, 4, -6, 6, 8].map((step) => {
    const angle = step * Math.PI / 8;
    return { x: radius * Math.sin(angle), z: -radius * Math.cos(angle) };
  }));
export const isSafeRespawn = (point) => distance(point, { x: 0, z: 0 }) < 6 || distance(point, vehicleRespawn) < 6;
const awayFrom = [portal, shop, depot, jailCell, jailGate];

function trackDistance(point, a, b) {
  const dx = b.x-a.x, dz = b.z-a.z, length = dx*dx+dz*dz;
  const progress = length ? Math.max(0, Math.min(1, ((point.x-a.x)*dx+(point.z-a.z)*dz)/length)) : 0;
  return Math.hypot(point.x-a.x-progress*dx, point.z-a.z-progress*dz);
}

export function safeActivityGround(point, { minZ, route, props }) {
  return Math.abs(point.x) <= 43 && point.z >= minZ + 1 && point.z <= 16 &&
    !isSafeRespawn(point) && !awayFrom.some((place) => distance(point, place) < 3.5) &&
    !route.some((node, index) => trackDistance(point, node, route[(index + 1) % route.length]) < 2.8) &&
    !blockingProp(props, point, point, 0.65);
}

export function activityBins(layout) {
  const stations = layout.route.filter((node) => node.id);
  const bins = [];
  for (const station of stations.length ? stations : [{ id: "entrance", z: 2 }]) {
    for (const side of [-1, 1]) {
      const point = [6, -7, 9, -10].map((offset) => ({ x: side * 7, z: station.z + offset })).find((point) => safeActivityGround(point, layout));
      if (point) bins.push({ id: station.id + ":" + side, ...point });
    }
  }
  return bins;
}

export class WorldCycle {
  constructor(view, targets, makeTarget, makeId = randomUUID) {
    this.view = view; this.targets = targets; this.makeTarget = makeTarget; this.makeId = makeId;
    this.settings = defaultCycleSettings;
    this.bins = [];
    this.carrying = new Map();
    this.previewTargets = new Set();
    this.spawnAt = 0;
    this.spawnIndex = 0;
    this.lastTick = 0;
  }

  begin(phase, now) {
    this.targets.clear(); this.carrying.clear(); this.previewTargets.clear();
    const night = phase === "night";
    Object.assign(this.view, {
      phase, status: "running", roundId: this.makeId(), revision: this.view.revision + 1,
      endsAt: now + 1000 * (night ? this.settings.nightSeconds : this.settings.daySeconds),
      remainingMs: 0, points: night ? this.settings.zombiePoints : this.settings.cleanupPoints,
      cap: night ? this.settings.zombieCap : this.settings.cleanupCap,
    });
    this.spawnAt = now; this.lastTick = now;
  }

  command(action, now) {
    const { view } = this;
    if (action === "day" || action === "night") this.begin(action, now);
    else if (action === "stop") {
      this.targets.clear(); this.carrying.clear(); this.previewTargets.clear();
      Object.assign(view, { phase: "day", status: "off", endsAt: 0, remainingMs: 0, roundId: "", revision: view.revision + 1 });
    } else if (action === "pause" && view.status === "running" && now < view.endsAt) {
      Object.assign(view, { status: "paused", remainingMs: view.endsAt - now, endsAt: 0, revision: view.revision + 1 });
    } else if (action === "resume" && view.status === "paused") {
      Object.assign(view, { status: "running", endsAt: now + view.remainingMs, remainingMs: 0, revision: view.revision + 1 });
      this.spawnAt = now + 2000; this.lastTick = now;
    } else return false;
    return true;
  }

  removeTarget(target) {
    this.targets.delete(target.id);
    this.previewTargets.delete(target.id);
    if (target.carrier) this.carrying.delete(target.carrier);
  }

  credit(target) {
    this.removeTarget(target);
    const { roundId, points, cap } = this.view;
    return { id: target.id, roundId, kind: target.kind, points, cap };
  }

  drop(sessionId) {
    const id = this.carrying.get(sessionId);
    const target = id && this.targets.get(id);
    this.carrying.delete(sessionId);
    if (!target) return false;
    target.carrier = "";
    return true;
  }

  firstHit(from, to, roundId, sessionId, nearest, now, allowPreview = false) {
    if (!this.active(roundId, now)) return null;
    let hit = null;
    for (const target of this.targets.values()) {
      if ((!allowPreview && this.previewTargets.has(target.id)) || target.carrier ||
          (target.kind === "cleanup" && this.carrying.has(sessionId))) continue;
      const fraction = target.kind === "zombie" ? playerHitFraction(from, to, target)
        : segmentHitFraction(from, to, { x: target.x, y: 0.52, z: target.z }, 0.62);
      if (fraction !== null && fraction < nearest) { hit = { target, fraction }; nearest = fraction; }
    }
    return hit;
  }

  active(roundId, now) {
    return this.view.roundId === roundId && this.view.status === "running" && now < this.view.endsAt;
  }

  hit(target, sessionId) {
    if (target.kind === "zombie") return this.credit(target);
    target.carrier = sessionId;
    this.carrying.set(sessionId, target.id);
    return null;
  }

  spawn(players, layout, night, preview) {
    const rowCount = Math.max(1, Math.ceil(layout.count / GALLERY_COLUMNS));
    const rowStart = blockPosition(0).z;
    const lanes = [-39, -21, -7, 7, 21, 39];
    const round = this.spawnIndex++;
    const anchor = players[round % players.length][1];
    const row = Math.min(rowCount-1, Math.max(0, Math.round((rowStart-anchor.z)/ROW_SPACING)));
    const candidates = preview || !this.targets.size
      ? nearbyOffsets.map(({ x, z }) => ({ x: anchor.x + x, z: anchor.z + z })) : [];
    for (let attempt = 0; attempt < 30; attempt++) {
      const nearbyRow = Math.min(rowCount-1, Math.max(0, row + [0, -1, 1, -2, 2][Math.floor(attempt / 6)]));
      candidates.push({ x: lanes[(round + attempt) % lanes.length], z: rowStart - nearbyRow * ROW_SPACING + (round % 2 ? -5 : 5) });
    }
    for (const candidate of candidates) {
      const gap = distance(candidate, anchor);
      if (gap > 33 || (night && gap < 8) || !safeActivityGround(candidate, layout)) continue;
      if (players.some(([, player]) => distance(candidate, player) < (night ? 6 : 1.5)) ||
          this.bins.some((bin) => distance(bin, candidate) < 4) || [...this.targets.values()].some((target) => distance(target, candidate) < 2)) continue;
      const target = this.makeTarget();
      const rotation = night ? Math.atan2(anchor.x - candidate.x, anchor.z - candidate.z) : 0;
      Object.assign(target, candidate, { id: this.makeId(), kind: night ? "zombie" : "cleanup", carrier: "", rotation });
      if (preview) this.previewTargets.add(target.id);
      this.targets.set(target.id, target);
      return;
    }
  }

  tick(now, players, layout, knock, reward, height) {
    for (const [sessionId] of this.carrying) if (!onFoot(players.get(sessionId))) this.drop(sessionId);
    const visitors = [...players];
    const teacherAlone = visitors.length === 1 && visitors[0][1].role === "teacher";
    if (this.previewTargets.size && !teacherAlone) {
      for (const id of this.previewTargets) {
        const target = this.targets.get(id);
        if (target) this.removeTarget(target);
      }
      this.previewTargets.clear();
      this.spawnAt = now;
    }
    if (this.view.status !== "running") return;
    if (now >= this.view.endsAt) this.begin(this.view.phase === "day" ? "night" : "day", now);
    const night = this.view.phase === "night";
    const eligible = visitors.filter(([, player]) => walking(player));
    const preview = teacherAlone && onFoot(visitors[0][1]);
    const dt = Math.min(0.1, (now - this.lastTick) / 1000);
    this.lastTick = now;
    if ((preview || eligible.length) && now >= this.spawnAt) {
      this.spawnAt = now + (night ? 3500 : 2500);
      const max = Math.min(night ? 12 : 24, Math.max(3, Math.ceil(eligible.length / (night ? 4 : 2))));
      if (this.targets.size < max) this.spawn(preview ? visitors : eligible, layout, night, preview);
    }
    if (!night) {
      for (const [sessionId, itemId] of this.carrying) {
        const player = players.get(sessionId), target = this.targets.get(itemId);
        if (!target || !player) continue;
        if (safeActivityGround(player, layout)) { target.x = player.x; target.z = player.z; }
        if (height(sessionId) < 0.4 && this.bins.some((bin) => distance(bin, player) <= 2.5)) {
          const completed = this.credit(target);
          if (player.role === "student") reward(sessionId, completed);
        }
      }
      return;
    }
    const chasable = eligible.filter(([, player]) => player.protectedUntil <= now && safeActivityGround(player, layout));
    for (const target of this.targets.values()) {
      let victim = null, nearest = 24;
      for (const [id, player] of chasable) {
        if (player.knocked) continue;
        const gap = distance(target, player);
        if (gap < nearest) { nearest = gap; victim = [id, player]; }
      }
      if (!victim) continue;
      const [id, player] = victim;
      if (nearest <= 1.05 && height(id) < 0.4) { knock(id, player); continue; }
      if (nearest <= 0.75) continue;
      target.rotation = Math.atan2(player.x-target.x, player.z-target.z);
      const step = Math.min(2.6 * dt, nearest-0.75);
      const next = { x: target.x + Math.sin(target.rotation) * step, z: target.z + Math.cos(target.rotation) * step };
      if (safeActivityGround(next, layout)) Object.assign(target, next);
    }
  }
}
