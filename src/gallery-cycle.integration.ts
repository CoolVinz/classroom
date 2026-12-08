import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { Client, type Room } from "@colyseus/sdk";
import { Elysia } from "elysia";

const database = process.env.CLASSROOM_TEST_DATABASE_URL;
test.skipIf(!database)("classroom cycle awards paid wand activity points in a live room", async () => {
  process.env.DATABASE_URL = database!;
  process.env.DATABASE_SSL = process.env.CLASSROOM_TEST_DATABASE_SSL ?? "disable";
  process.env.APP_URL = "http://localhost:3000";
  const { sql } = await import("./db/client");
  const { galleryRoutes } = await import("./routes/gallery");
  const { handleAppError } = await import("./error-handler");
  const { createSession, createStudentSession } = await import("./auth/session");
  const app = new Elysia().onError(handleAppError).use(galleryRoutes);
  const teacher = randomUUID(), student = randomUUID(), classroom = randomUUID(), membership = randomUUID(), assignment = randomUUID();
  const loadAccounts = Array.from({ length: 48 }, () => ({ account: randomUUID(), roster: randomUUID(), file: randomUUID() }));
  const probe = createServer();
  probe.listen(0, "127.0.0.1"); await once(probe, "listening");
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const server = spawn("node", ["src/server.mjs"], { cwd: "gallery-server", env: { ...process.env, PORT: String(port) }, stdio: "inherit" });
  const connected: Room[] = [];
  const base = `http://127.0.0.1:${port}`;
  const sendApi = (token: string, suffix: string, method = "GET", body?: unknown) => app.handle(new Request(
    `http://localhost/api/classrooms/${classroom}/gallery${suffix}`,
    { method, headers: { origin: "http://localhost:3000", cookie: "classroom_session=" + token, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined },
  ));
  const waitFor = async (condition: () => boolean, timeout = 3500) => {
    const deadline = Date.now() + timeout;
    while (!condition() && Date.now() < deadline) await Bun.sleep(25);
    expect(condition()).toBe(true);
  };
  const message = (room: Room, event: string) => {
    let stop: (() => void) | undefined;
    const result = Promise.race([
      new Promise<any>((resolve) => { stop = room.onMessage(event, resolve); }),
      Bun.sleep(3500).then(() => { throw new Error("No response for " + event); }),
    ]).finally(() => stop?.());
    return result;
  };
  const send = (room: Room, event: string, reply: string, body: unknown) => {
    const result = message(room, reply); room.send(event, body); return result;
  };
  const scene = (room: Room) => room.state as any;
  const player = (room: Room) => scene(room)?.players?.get(room.sessionId);
  try {
    let ready = false;
    for (let i = 0; i < 60 && !ready; i++) {
      try { ready = (await fetch(base + "/__healthcheck")).ok; } catch {}
      if (!ready) await Bun.sleep(100);
    }
    expect(ready).toBe(true);
    await sql.begin(async (tx) => {
      await tx`INSERT INTO classroom.teachers(id,username,display_name,password_hash) VALUES (${teacher},${teacher},'Cycle Teacher','unused')`;
      await tx`INSERT INTO classroom.classrooms(id,owner_id,name) VALUES (${classroom},${teacher},'Cycle QA')`;
      await tx`INSERT INTO classroom.student_accounts(id,email) VALUES (${student},${student + "@banjan.ac.th"})`;
      await tx`INSERT INTO classroom.students(id,classroom_id,display_name,student_number,account_id) VALUES (${membership},${classroom},'Cycle Student',1,${student})`;
      await tx`INSERT INTO classroom.assignments(id,classroom_id,title) VALUES (${assignment},${classroom},'Synthetic work')`;
      await tx`INSERT INTO classroom.files(classroom_id,assignment_id,student_id,kind,original_name,storage_name,media_type,size_bytes,submitted_by_account_id)
        VALUES (${classroom},${assignment},${membership},'submission','sample.pdf',${randomUUID()},'application/pdf',12,${student})`;
      await tx`INSERT INTO classroom.gallery_worlds(classroom_id,enabled,train_mode) VALUES (${classroom},true,'manual')`;
      await tx`INSERT INTO classroom.gallery_point_claims(gift_id,account_id,classroom_id)
        SELECT gen_random_uuid(),${student},${classroom} FROM generate_series(1,5)`;
      await tx`INSERT INTO classroom.gallery_purchases(account_id,classroom_id,item,request_id,price,remaining)
        VALUES (${student},${classroom},'wand',${randomUUID()},5,15)`;
    });
    const educator = await createSession(teacher), learner = await createStudentSession(student);
    const settings = { daySeconds: 90, nightSeconds: 60, cleanupPoints: 3, zombiePoints: 4, cleanupCap: 2, zombieCap: 5 };
    expect((await sendApi(learner, "/cycle", "PUT", settings)).status).toBe(401);
    expect((await sendApi(educator, "/cycle", "PUT", { ...settings, nightSeconds: 59 })).status).toBe(422);
    expect(await (await sendApi(educator, "/cycle", "PUT", settings)).json()).toEqual(settings);
    expect((await (await sendApi(learner, "")).json()).cycle).toEqual(settings);
    const clients = new Client(base);
    const join = async (token: string) => {
      const { ticket } = await (await sendApi(token, "/ticket", "POST")).json();
      const room = await clients.joinOrCreate("classroom", { classroomId: classroom, ticket });
      connected.push(room); await waitFor(() => Boolean(player(room)));
      return room;
    };
    const host = await join(educator);
    const command = async (room: Room, action: string, revision?: number) => {
      await Bun.sleep(230);
      return send(room, "cycle-command", "cycle-result", { action, revision: revision ?? scene(room).cycle.revision });
    };
    const castAt = (room: Room, target: { x: number; z: number }, y: number) => {
      const person = player(room);
      const dx = target.x - person.x - Math.sin(person.rotation) * 0.45;
      const dy = y - 1.45, dz = target.z - person.z - Math.cos(person.rotation) * 0.45;
      const length = Math.hypot(dx, dy, dz);
      return send(room, "cast", "cast-result", { shotId: randomUUID(), dx: dx/length, dy: dy/length, dz: dz/length });
    };
    expect(await command(host, "night")).toMatchObject({ ok: true });
    await waitFor(() => [...scene(host).cycleTargets.values()].some((item: any) => item.kind === "zombie"));
    const previewZombie = [...scene(host).cycleTargets.values()][0] as { id: string; x: number; z: number };
    expect(await castAt(host, previewZombie, 1.05)).toMatchObject({ ok: true });
    await waitFor(() => !scene(host).cycleTargets.has(previewZombie.id));
    expect(await command(host, "day")).toMatchObject({ ok: true });
    await waitFor(() => [...scene(host).cycleTargets.values()].some((item: any) => item.kind === "cleanup"));
    await Bun.sleep(2000);
    const previewLitter = [...scene(host).cycleTargets.values()][0] as { id: string; x: number; z: number };
    expect(await castAt(host, previewLitter, 0.52)).toMatchObject({ ok: true });
    await waitFor(() => scene(host).cycleTargets.get(previewLitter.id)?.carrier === host.sessionId);
    const previewIds = [...scene(host).cycleTargets.keys()];
    const guest = await join(learner);
    const setEquipment = (room: Room, equipped: boolean) => send(room, "wand-equipment", "wand-equipment-result",
      { requestId: randomUUID(), equipped });
    expect(await setEquipment(host, true)).toMatchObject({ ok: true, equipped: true });
    await waitFor(() => scene(guest).players.get(host.sessionId)?.wandEquipped === true);
    guest.send("wand-equipment", { requestId: randomUUID(), equipped: true });
    expect(await setEquipment(guest, false)).toMatchObject({ ok: true, equipped: false });
    await Bun.sleep(250);
    expect(scene(host).players.get(guest.sessionId).wandEquipped).toBe(false);
    expect(await setEquipment(guest, true)).toMatchObject({ ok: true, equipped: true });
    await waitFor(() => scene(host).players.get(guest.sessionId)?.wandEquipped === true);
    expect(await command(guest, "night")).toMatchObject({ ok: false });
    await waitFor(() => scene(guest).cycleTargets?.size > 0 &&
      previewIds.every((id) => !scene(guest).cycleTargets.has(id)));
    expect(scene(guest).cycle).toMatchObject({ phase: "day", status: "running", cap: 2, points: 3 });
    const dayId = scene(guest).cycle.roundId;
    expect(await command(host, "night", 0)).toMatchObject({ ok: false });
    expect(await command(host, "pause")).toMatchObject({ ok: true });
    await waitFor(() => scene(guest).cycle.status === "paused");
    const paused = scene(guest).cycle.remainingMs;
    await Bun.sleep(210);
    expect(scene(guest).cycle.remainingMs).toBe(paused);
    expect(await command(host, "resume")).toMatchObject({ ok: true });
    await waitFor(() => scene(guest).cycle.status === "running");
    const guestTarget = (kind: string) => [...scene(guest).cycleTargets.values()].find((item: any) => item.kind === kind && !item.carrier) as { x: number; z: number };
    expect(await castAt(guest, guestTarget("cleanup"), 0.52)).toMatchObject({ ok: true, spells: 14 });
    await waitFor(() => [...scene(guest).cycleTargets.values()].some((item: any) => item.carrier === guest.sessionId));
    const bin = [...scene(guest).cycleBins.values()][0];
    // Stay subscribed while movement and delivery run independently of receipt timing.
    let delivery: any;
    const stop = guest.onMessage("cycle-reward", (value) => { delivery = value; });
    for (let step = 0; step < 65 && !delivery; step++) {
      const person = player(guest), dx = bin.x-person.x, dz = bin.z-person.z;
      const scale = Math.min(1, 0.48 / Math.hypot(dx, dz));
      guest.send("move", { dx: dx*scale, dz: dz*scale, sequence: person.sequence + 1, movementEpoch: person.movementEpoch });
      await Bun.sleep(105);
    }
    stop();
    expect(delivery).toMatchObject({ roundId: dayId, points: 2, earned: 2, wallet: { balance: 2, spells: 14 } });
    expect(await command(host, "night")).toMatchObject({ ok: true });
    await waitFor(() => scene(guest).cycle.phase === "night" && scene(guest).cycleTargets?.size > 0);
    const nightId = scene(guest).cycle.roundId;
    expect(nightId).not.toBe(dayId);
    const result = message(guest, "cycle-reward");
    expect(await castAt(guest, guestTarget("zombie"), 1.05)).toMatchObject({ ok: true, spells: 13 });
    expect(await result).toMatchObject({ roundId: nightId, points: 4, earned: 4, wallet: { balance: 6, spells: 13 } });
    const recorded = await sql`SELECT kind, points FROM classroom.gallery_activity_rewards WHERE account_id=${student} ORDER BY kind`;
    expect([...recorded]).toEqual([{ kind: "cleanup", points: 2 }, { kind: "zombie", points: 4 }]);
    const [{ count }] = await sql`SELECT COUNT(*)::int AS count FROM classroom.gallery_activity_rewards WHERE classroom_id=${classroom}`;
    expect(count).toBe(2);
    expect(await command(host, "stop")).toMatchObject({ ok: true });
    await waitFor(() => scene(guest).cycle.status === "off" && scene(guest).cycleTargets.size === 0);
    await sql`UPDATE classroom.gallery_purchases
      SET remaining=1, use_ids=use_ids || ARRAY(SELECT gen_random_uuid() FROM generate_series(1,12))
      WHERE account_id=${student} AND classroom_id=${classroom}`;
    await Bun.sleep(2100);
    expect(await send(guest, "cast", "cast-result", { shotId: randomUUID(), dx: 0, dy: 0, dz: 1 }))
      .toMatchObject({ ok: true, spells: 0 });
    await waitFor(() => scene(host).players.get(guest.sessionId)?.wandEquipped === false);
    expect(await setEquipment(guest, true)).toMatchObject({ ok: false, equipped: false });

    await sql.begin(async (tx) => {
      for (const [index, { account, roster, file }] of loadAccounts.entries()) {
        await tx`INSERT INTO classroom.student_accounts(id,email) VALUES (${account},${account + "@banjan.ac.th"})`;
        await tx`INSERT INTO classroom.students(id,classroom_id,display_name,student_number,account_id)
          VALUES (${roster},${classroom},${"Synthetic visitor " + (index+2)},${index+2},${account})`;
        await tx`INSERT INTO classroom.files(classroom_id,assignment_id,student_id,kind,original_name,storage_name,media_type,size_bytes,submitted_by_account_id)
          VALUES (${classroom},${assignment},${roster},'submission','sample.pdf',${file},'application/pdf',12,${account})`;
      }
    });
    for (let i = 0; i < loadAccounts.length; i += 6) {
      await Promise.all(loadAccounts.slice(i, i + 6).map(async ({ account }) => join(await createStudentSession(account))));
    }
    await waitFor(() => scene(host).players.size === 50);
    expect(await command(host, "night")).toMatchObject({ ok: true });
    const started = performance.now();
    await waitFor(() => connected.every((room) => scene(room).cycle.phase === "night" && scene(room).cycle.status === "running" && scene(room).cycleTargets.size > 0));
    console.info("50 local connections received night state and a zombie within " + Math.round(performance.now() - started) + " ms of the teacher confirmation.");
    expect(await command(host, "stop")).toMatchObject({ ok: true });
    await waitFor(() => connected.every((room) => scene(room).cycle.status === "off"));
    await host.leave();
    connected.splice(connected.indexOf(host), 1);
    await waitFor(() => !scene(guest).players.has(host.sessionId));
    expect(player(await join(educator)).wandEquipped).toBe(false);
  } finally {
    await Promise.allSettled(connected.map((room) => room.leave()));
    server.kill(); if (server.exitCode === null) await once(server, "exit");
    await sql`DELETE FROM classroom.assignments WHERE classroom_id=${classroom}`;
    await sql`DELETE FROM classroom.students WHERE classroom_id=${classroom}`;
    await sql`DELETE FROM classroom.classrooms WHERE id=${classroom}`;
    await sql`DELETE FROM classroom.student_accounts WHERE id=${student}`;
    await sql`DELETE FROM classroom.student_accounts WHERE id=ANY(${loadAccounts.map(({ account }) => account)}::uuid[])`;
    await sql`DELETE FROM classroom.teachers WHERE id=${teacher}`;
  }
}, 60_000);
