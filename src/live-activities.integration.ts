import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, type Room } from "@colyseus/sdk";
import { Elysia } from "elysia";
import { activityRaceFinishX, activitySpawn, choiceZones, zoneCenter, zoneChoice } from "../gallery-server/src/live-activity-layout.mjs";

const database = process.env.CLASSROOM_TEST_DATABASE_URL;
test.skipIf(!database)("hosts live quizzes, discussions, polls, word clouds, mystery boxes, and reaction sprints", async () => {
  process.env.DATABASE_URL = database!;
  process.env.DATABASE_SSL = "disable";
  process.env.APP_URL = "http://localhost:3000";
  const root = await mkdtemp(join(tmpdir(), "classroom-live-test-"));
  process.env.UPLOAD_DIR = root;
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  process.env.GALLERY_WS_URL = "http://127.0.0.1:" + port;
  const { sql } = await import("./db/client");
  const { createSession, createStudentSession, deleteSession } = await import("./auth/session");
  const { liveActivityRoutes } = await import("./routes/live-activities");
  const { gradebookRoutes } = await import("./routes/gradebook");
  const { quizRoutes } = await import("./routes/quizzes");
  const { handleAppError } = await import("./error-handler");
  const { cleanupUnusedLessonImages } = await import("./file-storage");
  const app = new Elysia().onError(handleAppError).use(liveActivityRoutes).use(gradebookRoutes).use(quizRoutes);
  const server = spawn("node", ["src/server.mjs"], { cwd: "gallery-server", env: { ...process.env, PORT: String(port) }, stdio: "inherit" });
  const rooms: Room[] = [];
  const request = (token: string | null, path: string, method = "GET", body?: object) => app.handle(new Request("http://localhost/api" + path, {
    method, headers: { cookie: token ? "classroom_session=" + token : "", origin: "http://localhost:3000", "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  }));
  const read = async (token: string, path: string, method = "GET", body?: object) => {
    const response = await request(token, path, method, body);
    const result = await response.json();
    if (!response.ok) throw new Error(`${method} ${path} ${response.status}: ${JSON.stringify(result)}`);
    return result;
  };
  async function waitFor(condition: () => boolean | Promise<boolean>) {
    for (let i = 0; i < 220; i++) {
      if (await condition()) return;
      await Bun.sleep(35);
    }
    throw new Error("Timed out waiting for activity state");
  }
  const teacher = randomUUID(), outsider = randomUUID(), classroom = randomUUID(), quiz = randomUUID(), lesson = randomUUID(), image = randomUUID();
  const otherClassroom = randomUUID();
  const first = { id: randomUUID(), text: "ถูก", imageId: image };
  const second = { id: randomUUID(), text: "ผิด", imageId: null };
  const content = { description: "", questions: [
    { id: randomUUID(), type: "true-false", prompt: "คำถามที่หนึ่ง", choices: [first, second], correctChoiceId: first.id, imageId: null, points: 3, explanation: "เฉลยหนึ่ง" },
    { id: randomUUID(), type: "true-false", prompt: "คำถามที่สอง", choices: [first, second], correctChoiceId: second.id, imageId: null, points: 2, explanation: "เฉลยสอง" },
  ] };
  const studentRows = Array.from({ length: 51 }, (_, index) => ({
    id: randomUUID(), account_id: randomUUID(), student_number: index + 1, display_name: "Synthetic Student " + (index + 1),
  }));
  const createPath = `/classrooms/${classroom}/live-activities`;
  try {
    for (let i = 0; i < 70; i++) {
      try {
        if ((await fetch(process.env.GALLERY_WS_URL + "/__healthcheck")).ok) break;
      } catch {}
      await Bun.sleep(50);
    }
    await sql`INSERT INTO classroom.teachers(id,username,display_name,password_hash) VALUES
      (${teacher},${teacher},'Test Teacher','unused'),(${outsider},${outsider},'Other Teacher','unused')`;
    await sql`INSERT INTO classroom.classrooms(id,owner_id,name) VALUES(${classroom},${teacher},'Live QA')`;
    await sql`INSERT INTO classroom.student_accounts(id,email)
      SELECT account_id, account_id::text || '@banjan.ac.th' FROM jsonb_to_recordset(${sql.json(studentRows)}::jsonb) x(account_id uuid)`;
    await sql`INSERT INTO classroom.students(id,account_id,classroom_id,student_number,display_name)
      SELECT id,account_id,${classroom},student_number,display_name FROM jsonb_to_recordset(${sql.json(studentRows)}::jsonb)
      x(id uuid,account_id uuid,student_number integer,display_name text)`;
    await sql`UPDATE classroom.student_accounts SET avatar_settings=avatar_settings || '{"hatStyle":"wizard","hatColor":"#448822"}' WHERE id=${studentRows[0].account_id}`;
    await sql`INSERT INTO classroom.quizzes(id, owner_id, title, published_title, published_at, published_content)
      VALUES(${quiz},${teacher},'Synthetic Quiz','Synthetic Quiz',NOW(),${sql.json(content)})`;
    await sql`INSERT INTO classroom.quiz_images(id,quiz_id,original_name,storage_name,size_bytes,created_at)
      VALUES(${image},${quiz},'test.webp',${image},4,NOW()-INTERVAL '2 days')`;
    await Bun.write(join(root, image), "WebP");
    await sql`INSERT INTO classroom.lesson_pages(id,owner_id,title,published_title,published_at,published_blocks)
      VALUES(${lesson},${teacher},'Synthetic Lesson','Synthetic Lesson',NOW(),'[]')`;
    await sql`INSERT INTO classroom.classroom_lessons(classroom_id,lesson_id) VALUES(${classroom},${lesson})`;
    const hostToken = await createSession(teacher);
    const outsiderToken = await createSession(outsider);
    const studentTokens = await Promise.all(studentRows.map((student) => createStudentSession(student.account_id)));
    const firstToken = studentTokens[0];
    const { id } = await read(hostToken, createPath, "POST", { kind: "quiz", quizId: quiz, lessonId: lesson, questionSeconds: 120 });
    const path = "/live-activities/" + id;
    expect(await read(firstToken, `/student/live-activities?lessonId=${lesson}`)).toMatchObject([{ id }]);
    expect((await request(outsiderToken, path)).status).toBe(404);
    expect((await request(null, path)).status).toBe(401);
    expect((await request(outsiderToken, createPath, "POST", { kind: "discussion", title: "Other", prompt: "Other" })).status).toBe(404);
    expect((await request(hostToken, createPath, "POST", { kind: "discussion", title: "Second", prompt: "Duplicate" })).status).toBe(409);
    expect((await request(firstToken, path + "/images/" + image)).status).toBe(404);
    await sql`UPDATE classroom.quizzes SET published_content='{"description":"","questions":[]}' WHERE id=${quiz}`;
    await cleanupUnusedLessonImages();
    expect(await Bun.file(join(root, image)).exists()).toBe(true);

    const ws = new Client(process.env.GALLERY_WS_URL);
    async function connect(token: string, activityId = id) {
      const { ticket } = await read(token, "/live-activities/" + activityId + "/ticket", "POST");
      const room = await ws.joinOrCreate("live-activity", { activityId, ticket });
      room.onMessage("*", () => {});
      rooms.push(room);
      return { room, ticket };
    }

    const { room: host, ticket } = await connect(hostToken);
    await expect(ws.joinOrCreate("live-activity", { activityId: id, ticket })).rejects.toThrow();
    const players = await Promise.all(studentTokens.slice(0, 50).map((token) => connect(token).then((result) => result.room)));
    await waitFor(() => host.state?.players?.size === 51);
    await expect(connect(studentTokens[50])).rejects.toThrow();
    const stateOf = (room: Room) => host.state.players.get(room.sessionId);
    expect(stateOf(players[0])).toMatchObject({ displayName: studentRows[0].display_name, hatStyle: "wizard", hatColor: "#448822" });

    const command = async (action: string, recap?: string, target = path) => {
      const state = await read(hostToken, target);
      return read(hostToken, target + "/command", "POST", { action, recap, revision: state.revision });
    };
    await command("next");
    await waitFor(() => host.state.questionIndex === 0);
    const answering = await read(firstToken, path);
    expect(answering.question).toMatchObject({ prompt: content.questions[0].prompt });
    expect(answering.question).not.toHaveProperty("correctChoiceId");
    expect(answering.question).not.toHaveProperty("explanation");
    expect(answering.reveal).toBeNull();
    expect((await request(firstToken, path + "/images/" + image)).status).toBe(200);
    expect((await request(studentTokens[50], path + "/images/" + image)).status).toBe(404);
    expect((await request(firstToken, path + "/command", "POST", { action: "lock", revision: answering.revision })).status).toBe(401);
    await expect(connect(firstToken)).rejects.toThrow();

    const startY = stateOf(players[0]).y;
    for (const room of players) room.send("step", { questionIndex: 0, dx: 0, dy: -1 });
    await waitFor(() => stateOf(players[0]).y < startY);
    await Bun.sleep(90);
    players.forEach((room, index) => room.send("area", { questionIndex: 0, choice: index % 2 }));
    await waitFor(() => players.every((room, index) => stateOf(room).selected === index % 2));
    await Bun.sleep(90);
    players[0].send("area", { questionIndex: 0, choice: 1 });
    await waitFor(() => stateOf(players[0]).selected === 1);
    await Bun.sleep(90);
    players[0].send("area", { questionIndex: 0, choice: 0 });
    await waitFor(() => stateOf(players[0]).selected === 0);
    await players[0].leave();
    await waitFor(() => host.state.players.size === 50);
    const { room: returned } = await connect(firstToken);
    await waitFor(() => stateOf(returned)?.selected === 0);
    expect((await request(hostToken, path + "/command", "POST", { action: "lock", revision: answering.revision - 1 })).status).toBe(409);
    await command("lock");
    expect(await read(firstToken, path)).toMatchObject({ phase: "revealed", score: 3, reveal: { correctChoiceId: first.id, counts: [25, 25] } });
    await command("next");
    await waitFor(() => host.state.questionIndex === 1);
    returned.send("area", { questionIndex: 0, choice: 1 });
    await Bun.sleep(130);
    expect(stateOf(returned).selected).toBe(-1);
    returned.send("area", { questionIndex: 1, choice: 1 });
    await waitFor(() => stateOf(returned).selected === 1);
    await sql`UPDATE classroom.live_activities SET deadline=clock_timestamp()-INTERVAL '1 second' WHERE id=${id}`;
    players[1].send("area", { questionIndex: 1, choice: 1 });
    expect(await read(firstToken, path)).toMatchObject({ phase: "revealed", score: 5, reveal: { counts: [0, 1] } });
    await command("finish");
    const book = () => read(hostToken, `/classrooms/${classroom}/gradebook`);
    expect((await book()).items.find((item: { id: string }) => item.id === id)).toBeUndefined();
    expect((await read(hostToken, path + "/results")).slice(0, 2)).toMatchObject([{ score: 5 }, { score: 0 }]);
    expect((await read(hostToken, path + "/results")).at(-1)).toMatchObject({ joined: false, score: null });
    await read(hostToken, path + "/gradebook", "PUT", { include: true });
    const graded = await book();
    expect(graded.items).toContainEqual(expect.objectContaining({ id, maxScore: 5 }));
    expect(graded.scores).toContainEqual(expect.objectContaining({ itemId: id, studentId: studentRows[1].id, score: 0 }));
    expect(graded.scores.find((score: { studentId: string }) => score.studentId === studentRows[50].id)).toBeUndefined();
    await read(hostToken, path + "/gradebook", "PUT", { include: false });
    expect((await book()).items.find((item: { id: string }) => item.id === id)).toBeUndefined();

    const discussion = await read(hostToken, createPath, "POST", { kind: "discussion", title: "Synthetic recap", prompt: "เรารู้อะไรแล้ว?", lessonId: lesson });
    const discussionPath = "/live-activities/" + discussion.id;
    const { room: contributor } = await connect(firstToken, discussion.id);
    const secondToken = studentTokens[1];
    await command("open", undefined, discussionPath);
    expect((await request(secondToken, discussionPath + "/ideas", "POST", { text: "ยังไม่เข้าห้อง" })).status).toBe(403);
    const ideas = await Promise.all(Array.from({ length: 4 }, (_, index) => request(firstToken, discussionPath + "/ideas", "POST", { text: "ความคิด " + index })));
    expect(ideas.map((response) => response.status).sort()).toEqual([200, 200, 200, 409]);
    expect((await read(secondToken, discussionPath)).ideas).toEqual([]);
    const pending = (await read(hostToken, discussionPath)).ideas[0];
    expect(pending.author).toBe(studentRows[0].display_name);
    await read(hostToken, discussionPath + "/ideas/" + pending.id, "PUT", { approved: true });
    expect((await read(secondToken, discussionPath)).ideas).toMatchObject([{ id: pending.id, author: null }]);
    await command("finish", "สรุปภาษาไทย", discussionPath);
    expect(await read(secondToken, discussionPath)).toMatchObject({ phase: "finished", recap: "สรุปภาษาไทย" });
    expect(await read(secondToken, `/student/live-activities?lessonId=${lesson}`)).toContainEqual(expect.objectContaining({ id: discussion.id }));

    const pollBody = { kind: "poll", title: "Synthetic poll", prompt: "ชอบหัวข้อไหน?", lessonId: lesson, pollChoices: ["ภาพ", "เสียง"] };
    expect((await request(hostToken, createPath, "POST", { ...pollBody, pollChoices: ["Sketch", " sketch "] })).status).toBe(422);
    const privatePoll = await read(hostToken, createPath, "POST", pollBody);
    const privatePath = "/live-activities/" + privatePoll.id;
    const vote = (token: string, choiceIndex: number | null, target = privatePath) => request(token, target + "/vote", "PUT", { choiceIndex });
    const { room: privateVoter } = await connect(firstToken, privatePoll.id);
    const { room: observer } = await connect(secondToken, privatePoll.id);
    await command("open", undefined, privatePath);
    await waitFor(() => privateVoter.state?.phase === "answering" && observer.state?.players?.size === 2);
    expect((await vote(studentTokens[50], 0)).status).toBe(403);
    await sql`INSERT INTO classroom.classrooms(id,owner_id,name) VALUES(${otherClassroom},${outsider},'Other test class')`;
    await sql`INSERT INTO classroom.students(account_id,classroom_id,display_name)
      VALUES(${studentRows[50].account_id},${otherClassroom},'Outside student')`;
    await sql`UPDATE classroom.students SET archived_at=NOW() WHERE id=${studentRows[50].id}`;
    expect((await vote(studentTokens[50], 0)).status).toBe(404);
    expect((await request(studentTokens[50], privatePath)).status).toBe(404);
    await sql`UPDATE classroom.students SET archived_at=NULL WHERE id=${studentRows[50].id}`;
    expect((await vote(firstToken, 7)).status).toBe(422);
    privateVoter.send("area", { questionIndex: privateVoter.state.questionIndex, choice: 0 });
    await Bun.sleep(135);
    expect((await read(firstToken, privatePath)).selected).toBeNull();
    expect((await vote(firstToken, 0)).status).toBe(200);
    expect((await vote(firstToken, 0)).status).toBe(200);
    expect(await read(hostToken, privatePath)).toMatchObject({ selected: null, poll: { mode: "private", voted: 1, counts: null } });
    expect(await read(secondToken, privatePath)).toMatchObject({ selected: null, poll: { voted: null, counts: null } });
    await privateVoter.leave();
    await waitFor(() => observer.state.players.size === 1);
    const { room: privateReturn } = await connect(firstToken, privatePoll.id);
    await waitFor(() => observer.state.players.has(privateReturn.sessionId));
    expect(observer.state.players.get(privateReturn.sessionId).selected).toBe(-1);
    expect((await read(firstToken, privatePath)).selected).toBe(0);
    expect((await vote(secondToken, 0)).status).toBe(200);
    expect((await vote(secondToken, null)).status).toBe(200);
    expect((await vote(firstToken, 1)).status).toBe(200);
    await command("lock", undefined, privatePath);
    expect(await read(secondToken, privatePath)).toMatchObject({ phase: "finished", score: null, poll: { counts: [0, 1] } });
    expect((await vote(firstToken, 0)).status).toBe(409);
    expect((await request(hostToken, privatePath + "/gradebook", "PUT", { include: true })).status).toBe(409);
    await sql`DELETE FROM classroom.live_activity_choices WHERE activity_id=${privatePoll.id}`;
    expect((await read(firstToken, privatePath)).poll.counts).toEqual([0, 1]);
    expect(await read(studentTokens[50], `/student/live-activities?lessonId=${lesson}`)).toContainEqual(expect.objectContaining({ id: privatePoll.id }));

    const walkPoll = await read(hostToken, createPath, "POST", { ...pollBody, pollMode: "walk" });
    const walkPath = "/live-activities/" + walkPoll.id;
    const { room: walker } = await connect(firstToken, walkPoll.id);
    await command("open", undefined, walkPath);
    await waitFor(() => walker.state?.phase === "answering");
    expect((await vote(firstToken, 0, walkPath)).status).toBe(409);
    const pick = (choice: number | null) => walker.send("area", { questionIndex: 0, choice });
    const ownPlayer = () => walker.state.players.get(walker.sessionId);
    pick(0);
    await waitFor(() => ownPlayer()?.selected === 0);
    pick(null);
    await waitFor(() => ownPlayer().selected === -1);
    expect((await read(hostToken, walkPath)).poll.voted).toBe(0);
    pick(1);
    await waitFor(() => ownPlayer().selected === 1);
    await sql`UPDATE classroom.live_activities SET deadline=clock_timestamp()-INTERVAL '1 second' WHERE id=${walkPoll.id}`;
    pick(0);
    expect(await read(secondToken, walkPath)).toMatchObject({ phase: "finished", poll: { counts: [0, 1] } });

    const cloud = await read(hostToken, createPath, "POST", { kind: "word-cloud", title: "Synthetic cloud", prompt: "คำสำคัญ", lessonId: lesson });
    const cloudPath = "/live-activities/" + cloud.id;
    await connect(firstToken, cloud.id);
    await connect(secondToken, cloud.id);
    await command("open", undefined, cloudPath);
    const firstWord = await read(firstToken, cloudPath + "/ideas", "POST", { text: "  การเขียน   โค้ด  " });
    expect((await request(firstToken, cloudPath + "/ideas", "POST", { text: "การเขียน โค้ด" })).status).toBe(409);
    expect((await request(firstToken, cloudPath + "/ideas", "POST", { text: "น".repeat(41) })).status).toBe(422);
    const otherWord = await read(secondToken, cloudPath + "/ideas", "POST", { text: "การเขียน\tโค้ด" });
    const accent = await read(firstToken, cloudPath + "/ideas", "POST", { text: "Café" });
    expect((await request(firstToken, cloudPath + "/ideas", "POST", { text: "CAFE\u0301" })).status).toBe(409);
    expect((await read(studentTokens[50], cloudPath)).terms).toEqual([]);
    expect((await read(studentTokens[50], cloudPath)).ideas).toEqual([]);
    for (const word of [firstWord, otherWord, accent]) await read(hostToken, cloudPath + "/ideas/" + word.id, "PUT", { approved: true });
    expect(await read(secondToken, cloudPath)).toMatchObject({ terms: [{ text: "การเขียน โค้ด", count: 2 }, { text: "Café", count: 1 }] });
    expect((await read(studentTokens[50], cloudPath)).ideas.every((idea: { author: string | null }) => idea.author === null)).toBe(true);
    await command("finish", undefined, cloudPath);
    await read(hostToken, cloudPath + "/ideas/" + accent.id, "PUT", { approved: false });
    expect(await read(firstToken, cloudPath)).toMatchObject({ phase: "finished", recap: null, terms: [{ text: "การเขียน โค้ด", count: 2 }] });
    expect(await read(studentTokens[50], `/student/live-activities?lessonId=${lesson}`)).toContainEqual(expect.objectContaining({ id: cloud.id }));

    const mystery = await read(hostToken, createPath, "POST", { kind: "mystery-box", title: "Synthetic boxes", surpriseMessages: ["ขยับตัว", "ชมเพื่อน"] });
    const mysteryPath = "/live-activities/" + mystery.id;
    const lobby = await read(hostToken, mysteryPath);
    const start = () => request(hostToken, mysteryPath + "/command", "POST", { action: "open", revision: lobby.revision });
    const currentGallery = process.env.GALLERY_WS_URL;
    const oldGallery = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("live-activity-v2") });
    try {
      process.env.GALLERY_WS_URL = oldGallery.url.origin;
      const outdated = await start();
      expect(outdated.status).toBe(503);
      expect(await outdated.json()).toMatchObject({ error: expect.stringContaining("รุ่นเก่า") });
      delete process.env.GALLERY_WS_URL;
      const unavailable = await start();
      expect(unavailable.status).toBe(503);
      expect(await unavailable.json()).toMatchObject({ error: expect.stringContaining("เชื่อมต่อ") });
      expect(await read(hostToken, mysteryPath)).toMatchObject({ phase: "lobby", revision: lobby.revision });
    } finally {
      oldGallery.stop(true);
      process.env.GALLERY_WS_URL = currentGallery;
    }
    const { room: boxHunter } = await connect(firstToken, mystery.id);
    await command("open", undefined, mysteryPath);
    await waitFor(() => boxHunter.state?.phase === "discussion" && boxHunter.state.boxesReady && boxHunter.state.boxes?.size === 50);
    boxHunter.send("open-box", { boxId: "1" });
    await waitFor(async () => (await read(firstToken, mysteryPath)).gameResult?.result?.surprise);
    const boxResult = await read(firstToken, mysteryPath);
    expect(["ขยับตัว", "ชมเพื่อน"]).toContain(boxResult.gameResult.result.surprise);
    await waitFor(() => boxHunter.state.boxes.has("51") && !boxHunter.state.boxes.has("1"));
    let repeatedClaim: { boxSerial: number } | undefined;
    boxHunter.onMessage("box-result", (result) => { repeatedClaim = result; });
    boxHunter.send("open-box", { boxId: "51" });
    await waitFor(() => Boolean(repeatedClaim));
    expect(repeatedClaim).toEqual(boxResult.gameResult.result);
    expect((await read(hostToken, mysteryPath)).gameProgress).toBe(1);
    await command("finish", undefined, mysteryPath);
    expect((await read(hostToken, mysteryPath + "/results")).find((row: { id: string }) => row.id === studentRows[0].id).result.surprise)
      .toBe(boxResult.gameResult.result.surprise);

    const candidateBody = { kind: "mystery-box", title: "Synthetic candidate draw", candidateCount: 2 };
    for (const candidateCount of [0, 1.5, 51]) {
      expect((await request(hostToken, createPath, "POST", { ...candidateBody, candidateCount })).status).toBe(422);
    }
    const draw = await read(hostToken, createPath, "POST", candidateBody);
    const drawPath = "/live-activities/" + draw.id;
    const v4Gallery = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("live-activity-v4") });
    try {
      process.env.GALLERY_WS_URL = v4Gallery.url.origin;
      const { revision } = await read(hostToken, drawPath);
      expect((await request(hostToken, drawPath + "/command", "POST", { action: "open", revision })).status).toBe(503);
      expect(await read(hostToken, drawPath)).toMatchObject({ revision, phase: "lobby" });
    } finally {
      process.env.GALLERY_WS_URL = currentGallery;
      v4Gallery.stop(true);
    }
    const entrants: Room[] = [];
    for (const token of studentTokens.slice(0, 5)) entrants.push((await connect(token, draw.id)).room);
    await command("open", undefined, drawPath);
    await waitFor(() => entrants.every((room) => room.state?.boxesReady && room.state?.players?.has(room.sessionId)));
    entrants[0].send("open-box", { boxId: "1" });
    entrants[1].send("open-box", { boxId: "1" });
    await waitFor(async () => (await read(hostToken, drawPath)).gameProgress === 1);
    const [firstEntry, secondEntry] = await Promise.all([read(firstToken, drawPath), read(secondToken, drawPath)]);
    const losingClaim = firstEntry.gameResult ? 1 : 0;
    expect((firstEntry.gameResult ?? secondEntry.gameResult).result).toEqual({ entry: true, boxSerial: 1 });
    await waitFor(() => entrants[losingClaim].state.boxes.has("51"));
    entrants[losingClaim].send("open-box", { boxId: "51" });
    entrants[2].send("open-box", { boxId: "43" });
    entrants[3].send("open-box", { boxId: "44" });
    await waitFor(async () => (await read(hostToken, drawPath)).gameProgress === 4);
    await entrants[0].leave();
    const { room: returningEntrant } = await connect(firstToken, draw.id);
    await waitFor(() => returningEntrant.state?.boxesReady);
    const savedEntry = await read(firstToken, drawPath);
    expect(savedEntry).toMatchObject({ gameResult: { result: { entry: true } }, candidateDraw: { count: 2, selected: null, picked: false } });
    expect((await request(firstToken, drawPath + "/results")).status).toBe(401);

    await sql`UPDATE classroom.students SET archived_at=NOW() WHERE id=${studentRows[3].id}`;
    expect((await read(hostToken, drawPath)).gameProgress).toBe(3);
    const drawRevision = (await read(hostToken, drawPath)).revision;
    const finish = () => request(hostToken, drawPath + "/command", "POST", { action: "finish", revision: drawRevision });
    entrants[4].send("open-box", { boxId: "45" });
    const closed = await Promise.all([finish(), finish()]);
    expect(closed.map((response) => response.status).sort()).toEqual([200, 409]);
    const drawResult = await read(hostToken, drawPath);
    const selected = drawResult.candidateDraw.selected as { id: string; displayName: string }[];
    expect(selected).toHaveLength(2);
    expect(new Set(selected.map(({ id }) => id)).size).toBe(2);
    const drawRows = await read(hostToken, drawPath + "/results");
    for (const { id } of selected) {
      expect(drawRows.find((row: { id: string }) => row.id === id)).toMatchObject({ selected: true, result: { entry: true } });
    }
    expect(selected.some(({ id }) => id === studentRows[3].id)).toBe(false);
    expect(await read(firstToken, drawPath)).toMatchObject({
      candidateDraw: { count: 2, selected, picked: selected.some(({ id }) => id === studentRows[0].id) },
    });
    await sql`UPDATE classroom.students SET archived_at=NULL WHERE id=${studentRows[3].id}`;

    for (const withEntry of [true, false]) {
      const shortDraw = await read(hostToken, createPath, "POST", { ...candidateBody, candidateCount: 4 });
      const shortPath = "/live-activities/" + shortDraw.id;
      const { room } = await connect(firstToken, shortDraw.id);
      await command("open", undefined, shortPath);
      if (withEntry) {
        await waitFor(() => room.state?.boxesReady && room.state?.players?.has(room.sessionId));
        room.send("open-box", { boxId: "1" });
        await waitFor(async () => (await read(hostToken, shortPath)).gameProgress === 1);
      }
      await command("finish", undefined, shortPath);
      expect(await read(firstToken, shortPath)).toMatchObject({ candidateDraw: { count: 4, picked: withEntry,
        selected: withEntry ? [{ id: studentRows[0].id, displayName: studentRows[0].display_name }] : [] } });
    }

    const sprint = await read(hostToken, createPath, "POST", { kind: "reaction-sprint", title: "Synthetic race", selection: "last" });
    const sprintPath = "/live-activities/" + sprint.id;
    const { room: firstRunner } = await connect(firstToken, sprint.id);
    const { room: secondRunner } = await connect(secondToken, sprint.id);
    const { room: earlyRunner } = await connect(studentTokens[2], sprint.id);
    const { room: timedOutRunner } = await connect(studentTokens[4], sprint.id);
    await command("open", undefined, sprintPath);
    const running = await read(hostToken, sprintPath);
    expect(Date.parse(running.deadline) - Date.parse(running.gameSignalAt)).toBe(15000);
    await waitFor(() => earlyRunner.state?.phase === "answering");
    earlyRunner.send("step", { questionIndex: -1, dx: 1, dy: 0 });
    await waitFor(async () => (await sql`SELECT result FROM classroom.live_activity_game_results WHERE activity_id=${sprint.id}`)
      .some((row) => row.result.falseStart));
    const { room: lateRunner } = await connect(studentTokens[3], sprint.id);
    await waitFor(() => lateRunner.state?.phase === "answering");
    expect(await read(studentTokens[3], sprintPath)).toMatchObject({ raceEligible: false });
    lateRunner.send("step", { questionIndex: -1, dx: 1, dy: 0 });
    await Bun.sleep(100);
    expect(await sql`SELECT 1 FROM classroom.live_activity_game_results WHERE activity_id=${sprint.id} AND student_id=${studentRows[3].id}`).toHaveLength(0);
    await waitFor(() => firstRunner.state?.gameMode === "race" && firstRunner.state?.signalAt
      && Date.parse(firstRunner.state.signalAt) <= Date.now());
    const runToFinish = async (room: Room<any>, studentId: string, activityId = sprint.id) => {
      for (let index = 0; index < 45; index++) {
        if ((room.state.players.get(room.sessionId)?.x ?? 0) >= activityRaceFinishX) break;
        room.send("step", { questionIndex: -1, dx: 1, dy: 0 });
        await Bun.sleep(85);
      }
      await waitFor(async () => (await sql`SELECT result FROM classroom.live_activity_game_results
        WHERE activity_id=${activityId} AND student_id=${studentId}`).some((row) => Number.isFinite(row.result.finishMs)));
    };
    await runToFinish(firstRunner, studentRows[0].id);
    await runToFinish(secondRunner, studentRows[1].id);
    expect(await read(studentTokens[2], sprintPath)).toMatchObject({ gameResult: { result: { falseStart: true } } });
    // Wait close to the line, then attempt to cross only after the server deadline.
    const sendStep = () => timedOutRunner.send("step", { questionIndex: -1, dx: 1, dy: 0 });
    while (timedOutRunner.state.players.get(timedOutRunner.sessionId).x < activityRaceFinishX - 10) {
      sendStep();
      await Bun.sleep(85);
      if (Date.now() >= Date.parse(running.deadline)) throw new Error("Timed out reaching the finish area");
    }
    await Bun.sleep(Math.max(0, Date.parse(running.deadline) - Date.now() + 100));
    for (let i = 0; i < 6; i++) { sendStep(); await Bun.sleep(85); }
    const sprintResult = await read(firstToken, sprintPath);
    expect(sprintResult).toMatchObject({ phase: "finished", raceSelection: "last", gameMode: "race", raceStatus: "finished",
      gameOutcome: { selectedStudentId: studentRows[1].id, selectedDisplayName: studentRows[1].display_name } });
    expect(await read(secondToken, sprintPath)).toMatchObject({ raceStatus: "won" });
    expect(await read(studentTokens[2], sprintPath)).toMatchObject({ raceStatus: "false-start" });
    expect(await read(studentTokens[3], sprintPath)).toMatchObject({ raceStatus: "spectator" });
    expect(await read(studentTokens[4], sprintPath)).toMatchObject({ raceStatus: "did-not-finish", gameResult: null });
    expect(await read(firstToken, sprintPath)).toMatchObject({ raceStatus: "finished", gameOutcome: sprintResult.gameOutcome });
    const rankings = await read(hostToken, sprintPath + "/results");
    expect(rankings.find((row: { id: string }) => row.id === studentRows[1].id).selected).toBe(true);

    const firstRace = await read(hostToken, createPath, "POST", { kind: "reaction-sprint", title: "First finisher", selection: "first" });
    const firstRacePath = "/live-activities/" + firstRace.id;
    const { room: fastest } = await connect(firstToken, firstRace.id);
    const { room: slower } = await connect(secondToken, firstRace.id);
    await command("open", undefined, firstRacePath);
    await waitFor(() => fastest.state?.signalAt && Date.parse(fastest.state.signalAt) <= Date.now());
    await runToFinish(fastest, studentRows[0].id, firstRace.id);
    await runToFinish(slower, studentRows[1].id, firstRace.id);
    await sql`UPDATE classroom.live_activities SET deadline=clock_timestamp()-INTERVAL '1 second' WHERE id=${firstRace.id}`;
    expect(await read(firstToken, firstRacePath)).toMatchObject({ phase: "finished", raceStatus: "won" });
    expect(await read(secondToken, firstRacePath)).toMatchObject({ raceStatus: "finished" });

    const emptyRace = await read(hostToken, createPath, "POST", { kind: "reaction-sprint", title: "No finishers" });
    const emptyRacePath = "/live-activities/" + emptyRace.id;
    await command("open", undefined, emptyRacePath);
    await sql`UPDATE classroom.live_activities SET deadline=clock_timestamp()-INTERVAL '1 second' WHERE id=${emptyRace.id}`;
    expect(await read(hostToken, emptyRacePath)).toMatchObject({ phase: "finished", gameOutcome: { selectedStudentId: null } });

    const historySingle = randomUUID(), historyBulk = randomUUID(), historyProtected = randomUUID();
    await read(hostToken, path + "/gradebook", "PUT", { include: true });
    await sql`INSERT INTO classroom.live_activities(id,classroom_id,quiz_id,lesson_id,title,kind,phase,content_snapshot,recap)
      VALUES(${historySingle},${classroom},${quiz},${lesson},'History single','quiz','finished',${sql.json(content)},'Keep this recap until delete'),
        (${historyBulk},${classroom},${quiz},${lesson},'History bulk','quiz','cancelled',${sql.json(content)},'Bulk recap'),
        (${historyProtected},${classroom},${quiz},${lesson},'Graded history','quiz','finished',${sql.json(content)},'Keep grade')`;
    await sql`UPDATE classroom.live_activities SET include_in_gradebook=true WHERE id=${historyProtected}`;
    await sql`INSERT INTO classroom.live_activity_participants(activity_id,classroom_id,student_id)
      VALUES(${historySingle},${classroom},${studentRows[0].id}),(${historyBulk},${classroom},${studentRows[0].id}),
        (${historyProtected},${classroom},${studentRows[0].id})`;
    await sql`INSERT INTO classroom.live_activity_choices(activity_id,student_id,question_index,choice_index)
      VALUES(${historySingle},${studentRows[0].id},0,0),(${historyBulk},${studentRows[0].id},0,1),
        (${historyProtected},${studentRows[0].id},0,0)`;
    const hiddenHistoryIds = Array.from({ length: 105 }, () => randomUUID());
    await sql`INSERT INTO classroom.live_activities(id,classroom_id,quiz_id,title,kind,phase,content_snapshot,created_at)
      SELECT id,${classroom},${quiz},'History batch '||position,'quiz','finished',${sql.json(content)},
        CASE WHEN position=1 THEN TIMESTAMPTZ '2000-01-01 00:00:00+00' ELSE NOW() END
      FROM jsonb_to_recordset(${sql.json(hiddenHistoryIds.map((id, index) => ({ id, position: index + 1 })))}::jsonb) AS row_data(id uuid,position integer)`;
    const historyPath = `/classrooms/${classroom}/live-activities`;
    const singleDeletePath = historyPath + "/" + historySingle;
    expect((await request(outsiderToken, singleDeletePath, "DELETE", { expectedRevision: 0 })).status).toBe(404);
    expect((await request(studentTokens[2], singleDeletePath, "DELETE", { expectedRevision: 0 })).status).toBe(401);
    expect((await request(hostToken, `/classrooms/${otherClassroom}/live-activities/history/clear`, "DELETE", { expectedCount: 0 })).status).toBe(404);
    expect((await request(hostToken, singleDeletePath, "DELETE", { expectedRevision: 1 })).status).toBe(409);
    expect(await read(studentTokens[0], `/student/live-activities?lessonId=${lesson}`)).toContainEqual(expect.objectContaining({ id: historySingle }));
    await read(hostToken, singleDeletePath, "DELETE", { expectedRevision: 0 });
    expect((await request(hostToken, "/live-activities/" + historySingle)).status).toBe(404);
    expect(await read(studentTokens[0], `/student/live-activities?lessonId=${lesson}`)).not.toContainEqual(expect.objectContaining({ id: historySingle }));
    expect(await sql`SELECT 1 FROM classroom.live_activity_participants WHERE activity_id=${historySingle}`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM classroom.live_activity_choices WHERE activity_id=${historySingle}`).toHaveLength(0);
    expect(await sql`SELECT id FROM classroom.quizzes WHERE id=${quiz}`).toMatchObject([{ id: quiz }]);
    expect(await sql`SELECT id FROM classroom.lesson_pages WHERE id=${lesson}`).toMatchObject([{ id: lesson }]);
    const historyList = await read(hostToken, historyPath);
    expect(historyList.historyCounts.deletable).toBeGreaterThan(100);
    expect(historyList.activities).toHaveLength(100);
    expect(historyList.activities.some((activity: { id: string }) => activity.id === hiddenHistoryIds[0])).toBe(false);
    expect(historyList.historyCounts.protected).toBeGreaterThanOrEqual(1);
    expect((await request(hostToken, historyPath + "/" + historyProtected, "DELETE", { expectedRevision: 0 })).status).toBe(409);
    expect((await request(hostToken, historyPath + "/history/clear", "DELETE", { expectedCount: historyList.historyCounts.deletable + 1 })).status).toBe(409);
    const cleared = await read(hostToken, historyPath + "/history/clear", "DELETE", { expectedCount: historyList.historyCounts.deletable });
    expect(cleared).toEqual({ ok: true, deleted: historyList.historyCounts.deletable });
    expect((await request(hostToken, "/live-activities/" + historyBulk)).status).toBe(404);
    expect(await sql`SELECT l.id,l.include_in_gradebook AS "includeInGradebook",c.owner_id AS "ownerId",c.archived_at AS "archivedAt",q.trashed_at AS "quizTrashedAt"
      FROM classroom.live_activities l JOIN classroom.classrooms c ON c.id=l.classroom_id
      LEFT JOIN classroom.quizzes q ON q.id=l.quiz_id WHERE l.id=${historyProtected}`)
      .toMatchObject([{ id: historyProtected, includeInGradebook: true, ownerId: teacher, archivedAt: null, quizTrashedAt: null }]);
    expect((await request(hostToken, "/live-activities/" + historyProtected)).status).toBe(200);
    expect((await request(hostToken, path)).status).toBe(200);
    expect(await sql`SELECT id FROM classroom.live_activities WHERE id=ANY(${hiddenHistoryIds}::uuid[])`).toHaveLength(0);
    expect(await read(studentTokens[0], `/student/live-activities?lessonId=${lesson}`)).not.toContainEqual(expect.objectContaining({ id: historyBulk }));
    const afterClear = await read(hostToken, historyPath);
    expect(afterClear.historyCounts.deletable).toBe(0);
    expect((await read(hostToken, `/classrooms/${classroom}/gradebook`)).items.some((item: { id: string }) => item.id === historyProtected)).toBe(true);

    await deleteSession(firstToken);
    expect((await request(firstToken, discussionPath)).status).toBe(401);
    if (contributor.connection.isOpen) await contributor.leave().catch(() => {});
    await sql`UPDATE classroom.students SET archived_at=NOW() WHERE id=${studentRows[1].id}`;
    expect((await request(secondToken, discussionPath)).status).toBe(401);
    expect((await request(hostToken, "/quizzes/" + quiz + "/trash", "POST", { expectedRevision: 0 })).status).toBe(200);
    expect((await request(hostToken, path)).status).toBe(404);
    expect((await request(hostToken, "/quizzes/" + quiz + "/restore", "POST", { expectedRevision: 1 })).status).toBe(200);
    expect(await read(hostToken, path)).toMatchObject({ phase: "finished" });
    expect(choiceZones(8)).toHaveLength(8);
    const zone = zoneCenter(8, 7);
    expect(zoneChoice(8, zone.x, zone.y)).toBe(7);
    expect(zoneChoice(8, activitySpawn.x, activitySpawn.y)).toBe(-1);
  } finally {
    await Promise.allSettled(rooms.filter((room) => room.connection.isOpen).map((room) => room.leave()));
    server.kill();
    await sql`DELETE FROM classroom.live_activities WHERE classroom_id=${classroom}`;
    await sql`DELETE FROM classroom.classroom_lessons WHERE classroom_id=${classroom}`;
    await sql`DELETE FROM classroom.lesson_pages WHERE id=${lesson}`;
    await sql`DELETE FROM classroom.quizzes WHERE id=${quiz}`;
    await sql`DELETE FROM classroom.students WHERE classroom_id IN (${classroom}, ${otherClassroom})`;
    await sql`DELETE FROM classroom.student_accounts WHERE id=ANY(${studentRows.map((row) => row.account_id)}::uuid[])`;
    await sql`DELETE FROM classroom.classrooms WHERE id IN (${classroom}, ${otherClassroom})`;
    await sql`DELETE FROM classroom.teachers WHERE id=ANY(${[teacher, outsider]}::uuid[])`;
    await sql.end();
    await rm(root, { recursive: true, force: true });
  }
}, 70000);
