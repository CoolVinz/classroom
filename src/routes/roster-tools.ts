import { Elysia, t } from "elysia";
import type { ISql } from "postgres";
import { requireActor } from "../auth/session";
import { sql } from "../db/client";
import { HttpError } from "../http-error";
import { checkRequestOrigin, cleanText, validCalendarDate } from "../security";
import { toolClassParams, toolConflict, toolRoom, toolUuid } from "./teacher-tools";

const revision = t.Integer({ minimum: 1 });
const newRevision = t.Integer({ minimum: 0 });
const itemParams = t.Object({ id: toolUuid });
const equipmentFields = { tag: t.String({ minLength: 1, maxLength: 50 }), title: t.String({ minLength: 1, maxLength: 120 }) };
const categories = t.Union([t.Literal("answered"), t.Literal("presented"), t.Literal("helped")]);
const integer = (maximum: number) => t.Integer({ minimum: 1, maximum });
const date = t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });

async function lockRoom(db: ISql, teacher: string, classroom: string) {
  const [room] = await db`SELECT id FROM classroom.classrooms
    WHERE id = ${classroom} AND owner_id = ${teacher} AND archived_at IS NULL FOR SHARE`;
  if (!room) throw new HttpError(404, "ไม่พบห้องเรียนนี้");
}

async function lockActiveStudent(db: ISql, classroom: string, student: string) {
  const [row] = await db`SELECT id FROM classroom.students
    WHERE id = ${student} AND classroom_id = ${classroom} AND archived_at IS NULL FOR SHARE`;
  if (!row) throw new HttpError(404, "ไม่พบนักเรียนที่ใช้งานในห้องเรียนนี้");
}

function equipmentInput(input: { tag: string; title: string }) {
  const tag = cleanText(input.tag, 50);
  const title = cleanText(input.title, 120);
  if (!tag || !title) throw new HttpError(422, "กรอกรหัสและชื่ออุปกรณ์");
  return { tag, title };
}

function checkDate(day: string) {
  if (!validCalendarDate(day)) throw new HttpError(422, "วันที่ไม่ถูกต้อง");
}

export const rosterToolRoutes = new Elysia({ prefix: "/api" })
  .get("/classrooms/:classroomId/tools/seating", async ({ request, params, set }) => {
    const { id } = await requireActor(request);
    await toolRoom(id, params.classroomId);
    set.headers["cache-control"] = "no-store";
    const [row] = await sql`
      SELECT COALESCE(l.rows, 4) AS rows, COALESCE(l.columns, 6) AS columns, COALESCE(l.revision, 0) AS revision,
        COALESCE((
          SELECT json_agg(json_build_object('id', s.id, 'name', s.display_name, 'number', s.student_number, 'seat', a.seat)
            ORDER BY s.student_number NULLS LAST, s.display_name, s.id)
          FROM classroom.students s LEFT JOIN classroom.seat_assignments a ON a.student_id = s.id AND a.classroom_id = s.classroom_id
          WHERE s.classroom_id = c.id AND s.archived_at IS NULL
        ), '[]'::json) AS students
      FROM classroom.classrooms c LEFT JOIN classroom.seating_layouts l ON l.classroom_id = c.id
      WHERE c.id = ${params.classroomId} AND c.archived_at IS NULL`;
    if (!row) throw new HttpError(404, "ไม่พบห้องเรียนนี้");
    return row;
  }, { params: toolClassParams })
  .put("/classrooms/:classroomId/tools/seating", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const { id } = await requireActor(request);
    return sql.begin(async (tx) => {
      await lockRoom(tx, id, params.classroomId);
      const [layout] = await tx`SELECT revision FROM classroom.seating_layouts WHERE classroom_id = ${params.classroomId} FOR UPDATE`;
      if ((layout?.revision ?? 0) !== body.revision) toolConflict();
      const [lostSeat] = await tx`SELECT seat FROM classroom.seat_assignments
        WHERE classroom_id = ${params.classroomId} AND seat > ${body.rows * body.columns} LIMIT 1`;
      if (lostSeat) throw new HttpError(409, "ย้ายนักเรียนออกจากที่นั่งที่จะตัดออกก่อนปรับขนาด");
      const [saved] = layout
        ? await tx`UPDATE classroom.seating_layouts SET rows = ${body.rows}, columns = ${body.columns}, revision = revision + 1
          WHERE classroom_id = ${params.classroomId} RETURNING revision`
        : await tx`INSERT INTO classroom.seating_layouts (classroom_id, rows, columns)
          VALUES (${params.classroomId}, ${body.rows}, ${body.columns}) ON CONFLICT DO NOTHING RETURNING revision`;
      return saved ?? toolConflict();
    });
  }, { params: toolClassParams, body: t.Object({ rows: integer(20), columns: integer(20), revision: newRevision }) })
  .put("/classrooms/:classroomId/tools/seating/seat", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const { id } = await requireActor(request);
    return sql.begin(async (tx) => {
      await lockRoom(tx, id, params.classroomId);
      const [layout] = await tx`SELECT rows, columns, revision FROM classroom.seating_layouts
        WHERE classroom_id = ${params.classroomId} FOR UPDATE`;
      if (!layout || layout.revision !== body.revision) toolConflict();
      if (body.seat > layout.rows * layout.columns) throw new HttpError(422, "ที่นั่งอยู่นอกผัง");
      if (body.studentId) await lockActiveStudent(tx, params.classroomId, body.studentId);
      const assignments = await tx<{ seat: number; studentId: string }[]>`
        SELECT seat, student_id AS "studentId" FROM classroom.seat_assignments
        WHERE classroom_id = ${params.classroomId} AND (seat = ${body.seat} OR student_id = ${body.studentId}::uuid)`;
      const atSeat = assignments.find((entry) => entry.seat === body.seat);
      const source = assignments.find((entry) => entry.studentId === body.studentId);
      if (source?.seat === body.seat) return { revision: layout.revision as number };
      const [other] = atSeat && source
        ? await tx`SELECT id FROM classroom.students WHERE id = ${atSeat.studentId} AND archived_at IS NULL FOR SHARE` : [];
      await tx`DELETE FROM classroom.seat_assignments WHERE classroom_id = ${params.classroomId}
        AND (seat = ${body.seat} OR student_id = ${body.studentId}::uuid)`;
      if (body.studentId) await tx`INSERT INTO classroom.seat_assignments (classroom_id, seat, student_id)
        VALUES (${params.classroomId}, ${body.seat}, ${body.studentId})`;
      if (other && source) await tx`INSERT INTO classroom.seat_assignments (classroom_id, seat, student_id)
        VALUES (${params.classroomId}, ${source.seat}, ${other.id})`;
      const [changed] = await tx`UPDATE classroom.seating_layouts SET revision = revision + 1
        WHERE classroom_id = ${params.classroomId} RETURNING revision`;
      return changed;
    });
  }, { params: toolClassParams, body: t.Object({ seat: integer(400), studentId: t.Nullable(toolUuid), revision }) })
  .get("/teacher-tools/equipment", async ({ request, set }) => {
    const { id } = await requireActor(request);
    set.headers["cache-control"] = "no-store";
    const [items, loans, maintenance] = await Promise.all([
      sql`SELECT id, tag, title, archived, revision FROM classroom.equipment_items WHERE teacher_id = ${id}
        ORDER BY archived, title, tag, id`,
      sql`SELECT l.id, l.item_id AS "itemId", l.classroom_id AS "classroomId", c.name AS "classroomName",
          s.display_name AS "studentName", l.due_on::text AS "dueOn", l.borrowed_at AS "borrowedAt", l.returned_at AS "returnedAt",
          l.checkout_note AS "checkoutNote", l.return_note AS "returnNote"
        FROM classroom.equipment_loans l JOIN classroom.equipment_items i ON i.id = l.item_id
        JOIN classroom.classrooms c ON c.id = l.classroom_id LEFT JOIN classroom.students s ON s.id = l.student_id
        WHERE i.teacher_id = ${id} ORDER BY l.returned_at NULLS FIRST, l.borrowed_at DESC, l.id`,
      sql`SELECT m.id, m.item_id AS "itemId", i.tag, i.title AS "itemTitle", m.issue, m.repair_note AS "repairNote",
          m.opened_at AS "openedAt", m.closed_at AS "closedAt"
        FROM classroom.equipment_maintenance m JOIN classroom.equipment_items i ON i.id = m.item_id
        WHERE i.teacher_id = ${id} ORDER BY m.closed_at NULLS FIRST, m.opened_at DESC, m.id`,
    ]);
    return { items, loans, maintenance };
  })
  .post("/teacher-tools/equipment", async ({ request, body }) => {
    checkRequestOrigin(request);
    const { id } = await requireActor(request);
    const { tag, title } = equipmentInput(body);
    const [item] = await sql`INSERT INTO classroom.equipment_items (teacher_id, tag, title)
      VALUES (${id}, ${tag}, ${title}) ON CONFLICT DO NOTHING RETURNING id`;
    if (!item) throw new HttpError(409, "รหัสอุปกรณ์นี้มีอยู่แล้ว");
    return item;
  }, { body: t.Object(equipmentFields) })
  .put("/teacher-tools/equipment/:id", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const { id } = await requireActor(request);
    const { tag, title } = equipmentInput(body);
    try {
      return await sql.begin(async (tx) => {
        const [item] = await tx`SELECT id FROM classroom.equipment_items WHERE teacher_id = ${id}
          AND id = ${params.id} AND revision = ${body.revision} FOR UPDATE`;
        if (!item) toolConflict();
        if (body.archived) {
          const [loan] = await tx`SELECT id FROM classroom.equipment_loans WHERE item_id = ${params.id} AND returned_at IS NULL`;
          if (loan) throw new HttpError(409, "รับคืนอุปกรณ์ก่อนเก็บเข้าคลัง");
          const [repair] = await tx`SELECT id FROM classroom.equipment_maintenance WHERE item_id = ${params.id} AND closed_at IS NULL`;
          if (repair) throw new HttpError(409, "ปิดงานซ่อมก่อนเก็บอุปกรณ์เข้าคลัง");
        }
        await tx`UPDATE classroom.equipment_items SET tag = ${tag}, title = ${title},
          archived = ${body.archived}, revision = revision + 1 WHERE id = ${params.id}`;
        return { ok: true };
      });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "23505") {
        throw new HttpError(409, "รหัสอุปกรณ์นี้มีอยู่แล้ว");
      }
      throw error;
    }
  }, { params: itemParams, body: t.Object({ ...equipmentFields, archived: t.Boolean(), revision }) })
  .post("/teacher-tools/equipment/:id/checkout", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const { id } = await requireActor(request);
    if (body.dueOn) checkDate(body.dueOn);
    return sql.begin(async (tx) => {
      await lockRoom(tx, id, body.classroomId);
      await lockActiveStudent(tx, body.classroomId, body.studentId);
      const [item] = await tx`SELECT id FROM classroom.equipment_items WHERE teacher_id = ${id}
        AND id = ${params.id} AND NOT archived FOR UPDATE`;
      if (!item) throw new HttpError(404, "ไม่พบอุปกรณ์ที่ให้ยืมได้");
      const [repair] = await tx`SELECT id FROM classroom.equipment_maintenance WHERE item_id = ${params.id} AND closed_at IS NULL`;
      if (repair) throw new HttpError(409, "อุปกรณ์นี้อยู่ระหว่างซ่อมและยังให้ยืมไม่ได้");
      const [loan] = await tx`INSERT INTO classroom.equipment_loans (item_id, classroom_id, student_id, due_on, checkout_note)
        VALUES (${params.id}, ${body.classroomId}, ${body.studentId}, ${body.dueOn}::date, ${body.note.trim()})
        ON CONFLICT (item_id) WHERE returned_at IS NULL DO NOTHING RETURNING id`;
      if (!loan) throw new HttpError(409, "อุปกรณ์นี้ถูกยืมอยู่");
      return loan;
    });
  }, { params: itemParams, body: t.Object({ classroomId: toolUuid, studentId: toolUuid, dueOn: t.Nullable(date), note: t.String({ maxLength: 500 }) }) })
  .post("/teacher-tools/equipment/:id/maintenance", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const { id } = await requireActor(request);
    const issue = cleanText(body.issue, 1000);
    if (!issue) throw new HttpError(422, "ระบุปัญหาที่พบก่อน");
    return sql.begin(async (tx) => {
      const [item] = await tx`SELECT id FROM classroom.equipment_items WHERE teacher_id = ${id}
        AND id = ${params.id} AND NOT archived FOR UPDATE`;
      if (!item) throw new HttpError(404, "ไม่พบอุปกรณ์ที่ใช้งานอยู่");
      const [record] = await tx`INSERT INTO classroom.equipment_maintenance (item_id, issue)
        VALUES (${params.id}, ${issue}) ON CONFLICT (item_id) WHERE closed_at IS NULL DO NOTHING RETURNING id`;
      if (!record) throw new HttpError(409, "อุปกรณ์นี้มีรายการซ่อมที่ยังไม่ปิด");
      return record;
    });
  }, { params: itemParams, body: t.Object({ issue: t.String({ minLength: 1, maxLength: 1000 }) }) })
  .post("/teacher-tools/equipment/maintenance/:id/close", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const { id } = await requireActor(request);
    return sql.begin(async (tx) => {
      const [maintenance] = await tx`SELECT m.item_id AS "itemId" FROM classroom.equipment_maintenance m
        JOIN classroom.equipment_items i ON i.id = m.item_id WHERE m.id = ${params.id} AND i.teacher_id = ${id}`;
      if (!maintenance) throw new HttpError(404, "ไม่พบรายการซ่อมนี้");
      await tx`SELECT id FROM classroom.equipment_items WHERE id = ${maintenance.itemId} AND teacher_id = ${id} FOR UPDATE`;
      const [closed] = await tx`UPDATE classroom.equipment_maintenance SET repair_note = ${cleanText(body.repairNote, 1000)},
        closed_at = clock_timestamp() WHERE id = ${params.id} AND closed_at IS NULL RETURNING id`;
      if (!closed) throw new HttpError(409, "รายการซ่อมนี้ปิดไปแล้ว");
      return { ok: true };
    });
  }, { params: itemParams, body: t.Object({ repairNote: t.String({ maxLength: 1000 }) }) })
  .post("/teacher-tools/equipment/loans/:id/return", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const { id } = await requireActor(request);
    const [loan] = await sql`UPDATE classroom.equipment_loans l SET returned_at = clock_timestamp(), return_note = ${body.note.trim()}
      FROM classroom.equipment_items i WHERE l.item_id = i.id AND i.teacher_id = ${id}
        AND l.id = ${params.id} AND l.returned_at IS NULL RETURNING l.id`;
    if (!loan) toolConflict();
    return { ok: true };
  }, { params: itemParams, body: t.Object({ note: t.String({ maxLength: 500 }) }) })
  .get("/classrooms/:classroomId/tools/rotation", async ({ request, params, set }) => {
    const { id } = await requireActor(request);
    await toolRoom(id, params.classroomId);
    set.headers["cache-control"] = "no-store";
    const [rotation] = await sql`SELECT group_set_id AS "groupSetId", stations, teams, minutes,
      round, ends_at AS "endsAt", revision FROM classroom.lab_rotations WHERE classroom_id = ${params.classroomId}`;
    return { rotation: rotation ?? null };
  }, { params: toolClassParams })
  .post("/classrooms/:classroomId/tools/rotation", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const { id } = await requireActor(request);
    const stations = body.stations.map((station) => station.trim()).filter(Boolean);
    if (!stations.length || new Set(stations).size !== stations.length) throw new HttpError(422, "ระบุชื่อฐานที่ต่างกันอย่างน้อยหนึ่งฐาน");
    return sql.begin(async (tx) => {
      await lockRoom(tx, id, params.classroomId);
      const [groupSet] = await tx`SELECT id FROM classroom.group_sets WHERE id = ${body.groupSetId}
        AND classroom_id = ${params.classroomId} AND status IN ('open', 'locked') FOR SHARE`;
      if (!groupSet) throw new HttpError(422, "เลือกชุดกลุ่มที่เปิดอยู่ของห้องนี้");
      const teams = (await tx<{ name: string }[]>`SELECT g.name FROM classroom.student_groups g
        WHERE g.group_set_id = ${body.groupSetId} AND EXISTS (
          SELECT 1 FROM classroom.group_memberships m JOIN classroom.students s ON s.id = m.student_id
          WHERE m.group_id = g.id AND s.archived_at IS NULL
        ) ORDER BY g.created_at, g.id`).map(({ name }) => name);
      if (!teams.length) throw new HttpError(422, "ยังไม่มีกลุ่มที่มีนักเรียนในชุดนี้");
      const [saved] = body.revision === 0
        ? await tx`INSERT INTO classroom.lab_rotations (classroom_id, group_set_id, stations, teams, minutes, ends_at)
          VALUES (${params.classroomId}, ${body.groupSetId}, ${stations}::text[], ${teams}::text[], ${body.minutes}, clock_timestamp() + make_interval(mins => ${body.minutes}))
          ON CONFLICT DO NOTHING RETURNING revision`
        : await tx`UPDATE classroom.lab_rotations SET group_set_id = ${body.groupSetId},
            stations = ${stations}::text[], teams = ${teams}::text[], minutes = ${body.minutes}, round = 0,
            ends_at = clock_timestamp() + make_interval(mins => ${body.minutes}), revision = revision + 1
          WHERE classroom_id = ${params.classroomId} AND revision = ${body.revision} RETURNING revision`;
      return saved ?? toolConflict();
    });
  }, { params: toolClassParams, body: t.Object({ groupSetId: toolUuid, stations: t.Array(t.String({ maxLength: 80 }), { minItems: 1, maxItems: 40 }), minutes: integer(120), revision: newRevision }) })
  .post("/classrooms/:classroomId/tools/rotation/advance", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const { id } = await requireActor(request);
    const [changed] = await sql`UPDATE classroom.lab_rotations r SET round = r.round + 1, revision = r.revision + 1,
      ends_at = CASE WHEN r.round + 1 < GREATEST(cardinality(r.stations), cardinality(r.teams))
        THEN clock_timestamp() + make_interval(mins => r.minutes) ELSE NULL END
      FROM classroom.classrooms c WHERE r.classroom_id = c.id AND c.id = ${params.classroomId}
        AND c.owner_id = ${id} AND c.archived_at IS NULL AND r.ends_at IS NOT NULL AND r.revision = ${body.revision}
      RETURNING r.revision`;
    return changed ?? toolConflict();
  }, { params: toolClassParams, body: t.Object({ revision }) })
  .get("/classrooms/:classroomId/tools/participation", async ({ request, params, query, set }) => {
    const { id } = await requireActor(request);
    await toolRoom(id, params.classroomId);
    checkDate(query.day);
    set.headers["cache-control"] = "no-store";
    return sql`
      SELECT s.id, s.display_name AS name, s.student_number AS number, s.archived_at IS NOT NULL AS archived,
        COALESCE(MAX(p.count) FILTER (WHERE p.category = 'answered'), 0) AS answered,
        COALESCE(MAX(p.count) FILTER (WHERE p.category = 'presented'), 0) AS presented,
        COALESCE(MAX(p.count) FILTER (WHERE p.category = 'helped'), 0) AS helped
      FROM classroom.students s LEFT JOIN classroom.participation_counts p ON p.student_id = s.id
        AND p.classroom_id = s.classroom_id AND p.day = ${query.day}::date
      WHERE s.classroom_id = ${params.classroomId}
      GROUP BY s.id HAVING s.archived_at IS NULL OR MAX(p.count) > 0
      ORDER BY s.archived_at NULLS FIRST, s.student_number NULLS LAST, s.display_name, s.id`;
  }, { params: toolClassParams, query: t.Object({ day: date }) })
  .post("/classrooms/:classroomId/tools/participation", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const { id } = await requireActor(request);
    checkDate(body.day);
    return sql.begin(async (tx) => {
      await lockRoom(tx, id, params.classroomId);
      await lockActiveStudent(tx, params.classroomId, body.studentId);
      const [added] = await tx`INSERT INTO classroom.participation_counts (classroom_id, student_id, day, category, count)
        VALUES (${params.classroomId}, ${body.studentId}, ${body.day}::date, ${body.category}, ${Math.max(0, body.delta)})
        ON CONFLICT (classroom_id, day, student_id, category) DO UPDATE
          SET count = GREATEST(0, LEAST(999, classroom.participation_counts.count + ${body.delta}::int))
        RETURNING count`;
      return added;
    });
  }, { params: toolClassParams, body: t.Object({ day: date, studentId: toolUuid, category: categories, delta: t.Union([t.Literal(-1), t.Literal(1)]) }) });
