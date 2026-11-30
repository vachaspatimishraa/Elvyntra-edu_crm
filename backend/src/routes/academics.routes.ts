import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import { requireTenant } from '../middleware/tenant.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError, ConflictError, NotFoundError } from '../utils/errors.js';
import { assertOrgScoped } from '../utils/validation.js';

export const academicsRouter = Router();
academicsRouter.use(requireAuth, requireTenant);

const ACADEMICS_READ_PERMS = [
  'academics.view',
  'academics.manage',
  'timetable.manage',
  'students.view',
  'students.manage',
  'admissions.view',
  'admissions.manage',
  'leads.view',
  'leads.manage',
  'fees.view',
  'fees.structures.manage',
  'fees.invoices.manage',
  'fees.payments.collect',
];

// Programs (School Classes / College Courses)
academicsRouter.get(
  '/programs',
  requirePermission(...ACADEMICS_READ_PERMS),
  asyncHandler((req, res) => {
    const items = getDb()
      .prepare(
        `SELECT p.*, b.name AS branch_name,
                (SELECT COUNT(*) FROM students st WHERE st.program_id = p.id) AS student_count
         FROM academic_programs p
         LEFT JOIN branches b ON b.id = p.branch_id
         WHERE p.organization_id = ?
         ORDER BY p.sort_order ASC, p.name ASC`,
      )
      .all(req.tenantId);
    res.json({ items });
  }),
);

academicsRouter.post(
  '/programs',
  requirePermission('academics.manage'),
  asyncHandler((req, res) => {
    const schema = z.object({
      name: z.string().min(1),
      code: z.string().min(1),
      programKind: z.enum(['school_class', 'college_course']),
      branchId: z.string().optional(),
      durationLabel: z.string().optional(),
      sortOrder: z.number().int().optional(),
    });
    const data = schema.parse(req.body);
    const db = getDb();
    assertOrgScoped(db, 'branches', data.branchId, req.tenantId!, 'Branch');
    const id = uuidv4();
    db
      .prepare(`
        INSERT INTO academic_programs (id, organization_id, branch_id, name, code, program_kind, duration_label, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(id, req.tenantId, data.branchId || null, data.name.trim(), data.code.trim().toUpperCase(), data.programKind, data.durationLabel || null, data.sortOrder ?? 0);
    res.status(201).json({ item: getDb().prepare('SELECT * FROM academic_programs WHERE id = ?').get(id) });
  }),
);

academicsRouter.delete(
  '/programs/:id',
  requirePermission('academics.manage'),
  asyncHandler((req, res) => {
    const db = getDb();
    const existing = db
      .prepare('SELECT id FROM academic_programs WHERE id = ? AND organization_id = ?')
      .get(req.params.id, req.tenantId);
    if (!existing) throw new NotFoundError('Program/Class not found');

    const hasCohort = db
      .prepare('SELECT id FROM academic_cohorts WHERE program_id = ? AND organization_id = ? LIMIT 1')
      .get(req.params.id, req.tenantId);
    const hasStudent = db
      .prepare('SELECT id FROM students WHERE program_id = ? AND organization_id = ? LIMIT 1')
      .get(req.params.id, req.tenantId);
    if (hasCohort || hasStudent) {
      throw new AppError(
        'Cannot delete program while sections/semesters or students are assigned to it',
        409,
        'PROGRAM_IN_USE',
      );
    }

    db.prepare('DELETE FROM academic_programs WHERE id = ? AND organization_id = ?').run(req.params.id, req.tenantId);
    res.json({ deleted: true });
  }),
);

// Cohorts (Sections / Semesters)
academicsRouter.get(
  '/cohorts',
  requirePermission(...ACADEMICS_READ_PERMS),
  asyncHandler((req, res) => {
    const programId = typeof req.query.programId === 'string' ? req.query.programId : null;
    const params: unknown[] = [req.tenantId];
    let filter = '';
    if (programId) {
      filter = ' AND c.program_id = ?';
      params.push(programId);
    }
    const items = getDb()
      .prepare(
        `SELECT c.*, p.name AS program_name, p.code AS program_code, s.name AS session_name,
                TRIM(COALESCE(e.first_name, '') || ' ' || COALESCE(e.last_name, '')) AS class_teacher_name,
                (SELECT COUNT(*) FROM students st WHERE st.cohort_id = c.id) AS student_count
         FROM academic_cohorts c
         JOIN academic_programs p ON p.id = c.program_id
         JOIN academic_sessions s ON s.id = c.session_id
         LEFT JOIN employees e ON e.id = c.class_teacher_id
         WHERE c.organization_id = ? ${filter}
         ORDER BY p.sort_order ASC, c.name ASC`,
      )
      .all(...params);
    res.json({ items });
  }),
);

academicsRouter.post(
  '/cohorts',
  requirePermission('academics.manage'),
  asyncHandler((req, res) => {
    const schema = z.object({
      programId: z.string().min(1),
      sessionId: z.string().min(1),
      name: z.string().min(1),
      cohortKind: z.enum(['section', 'semester_batch']),
      capacity: z.number().int().positive().optional(),
      classTeacherId: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const db = getDb();
    assertOrgScoped(db, 'academic_programs', data.programId, req.tenantId!, 'Program');
    assertOrgScoped(db, 'academic_sessions', data.sessionId, req.tenantId!, 'Academic session');
    assertOrgScoped(db, 'employees', data.classTeacherId, req.tenantId!, 'Class teacher');
    const id = uuidv4();
    db
      .prepare(`
        INSERT INTO academic_cohorts (id, organization_id, session_id, program_id, name, cohort_kind, capacity, class_teacher_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(id, req.tenantId, data.sessionId, data.programId, data.name.trim(), data.cohortKind, data.capacity ?? 60, data.classTeacherId || null);
    res.status(201).json({ item: getDb().prepare('SELECT * FROM academic_cohorts WHERE id = ?').get(id) });
  }),
);

academicsRouter.delete(
  '/cohorts/:id',
  requirePermission('academics.manage'),
  asyncHandler((req, res) => {
    const db = getDb();
    const existing = db
      .prepare('SELECT id FROM academic_cohorts WHERE id = ? AND organization_id = ?')
      .get(req.params.id, req.tenantId);
    if (!existing) throw new NotFoundError('Section/Semester not found');

    const hasStudent = db
      .prepare('SELECT id FROM students WHERE cohort_id = ? AND organization_id = ? LIMIT 1')
      .get(req.params.id, req.tenantId);
    const hasTimetable = db
      .prepare('SELECT id FROM timetable_slots WHERE cohort_id = ? AND organization_id = ? LIMIT 1')
      .get(req.params.id, req.tenantId);
    if (hasStudent || hasTimetable) {
      throw new AppError(
        'Cannot delete section/semester while students or timetable slots are assigned to it',
        409,
        'COHORT_IN_USE',
      );
    }

    db.prepare('DELETE FROM academic_cohorts WHERE id = ? AND organization_id = ?').run(req.params.id, req.tenantId);
    res.json({ deleted: true });
  }),
);

// Subjects
academicsRouter.get(
  '/subjects',
  requirePermission(...ACADEMICS_READ_PERMS),
  asyncHandler((req, res) => {
    const cohortId = typeof req.query.cohortId === 'string' ? req.query.cohortId : null;
    const params: unknown[] = [req.tenantId];
    let filter = '';
    if (cohortId) {
      filter = ' AND (s.cohort_id = ? OR s.cohort_id IS NULL)';
      params.push(cohortId);
    }
    const items = getDb()
      .prepare(
        `SELECT s.*, p.name AS program_name, c.name AS cohort_name,
                TRIM(COALESCE(e.first_name, '') || ' ' || COALESCE(e.last_name, '')) AS teacher_name
         FROM subjects s
         JOIN academic_programs p ON p.id = s.program_id
         LEFT JOIN academic_cohorts c ON c.id = s.cohort_id
         LEFT JOIN employees e ON e.id = s.teacher_id
         WHERE s.organization_id = ? ${filter}
         ORDER BY s.name ASC`,
      )
      .all(...params);
    res.json({ items });
  }),
);

academicsRouter.post(
  '/subjects',
  requirePermission('academics.manage'),
  asyncHandler((req, res) => {
    const schema = z.object({
      programId: z.string().min(1),
      cohortId: z.string().optional(),
      name: z.string().min(1),
      code: z.string().min(1),
      credits: z.number().int().positive().optional(),
      subjectType: z.enum(['core', 'elective', 'lab']).optional(),
      teacherId: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const db = getDb();
    assertOrgScoped(db, 'academic_programs', data.programId, req.tenantId!, 'Program');
    assertOrgScoped(db, 'academic_cohorts', data.cohortId, req.tenantId!, 'Cohort');
    assertOrgScoped(db, 'employees', data.teacherId, req.tenantId!, 'Teacher');
    const id = uuidv4();
    db
      .prepare(`
        INSERT INTO subjects (id, organization_id, program_id, cohort_id, name, code, credits, subject_type, teacher_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(id, req.tenantId, data.programId, data.cohortId || null, data.name.trim(), data.code.trim().toUpperCase(), data.credits ?? 1, data.subjectType ?? 'core', data.teacherId || null);
    res.status(201).json({ item: getDb().prepare('SELECT * FROM subjects WHERE id = ?').get(id) });
  }),
);

// Timetable Slots with Conflict Detection
academicsRouter.get(
  '/timetable',
  requirePermission('academics.view', 'academics.manage', 'timetable.manage'),
  asyncHandler((req, res) => {
    const cohortId = typeof req.query.cohortId === 'string' ? req.query.cohortId : null;
    const params: unknown[] = [req.tenantId];
    let filter = '';
    if (cohortId) {
      filter = ' AND t.cohort_id = ?';
      params.push(cohortId);
    }
    const items = getDb()
      .prepare(
        `SELECT t.*, sub.name AS subject_name, sub.code AS subject_code,
                c.name AS cohort_name, p.name AS program_name,
                TRIM(COALESCE(e.first_name, '') || ' ' || COALESCE(e.last_name, '')) AS teacher_name
         FROM timetable_slots t
         JOIN subjects sub ON sub.id = t.subject_id
         JOIN academic_cohorts c ON c.id = t.cohort_id
         JOIN academic_programs p ON p.id = c.program_id
         LEFT JOIN employees e ON e.id = t.teacher_id
         WHERE t.organization_id = ? ${filter}
         ORDER BY CASE t.day_of_week
           WHEN 'Mon' THEN 1 WHEN 'Tue' THEN 2 WHEN 'Wed' THEN 3
           WHEN 'Thu' THEN 4 WHEN 'Fri' THEN 5 ELSE 6 END,
           t.start_time ASC`,
      )
      .all(...params);
    res.json({ items });
  }),
);

academicsRouter.post(
  '/timetable',
  requirePermission('academics.manage', 'timetable.manage'),
  asyncHandler((req, res) => {
    const schema = z.object({
      sessionId: z.string().min(1),
      cohortId: z.string().min(1),
      subjectId: z.string().min(1),
      teacherId: z.string().optional(),
      dayOfWeek: z.enum(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']),
      startTime: z.string().regex(/^\d{2}:\d{2}$/),
      endTime: z.string().regex(/^\d{2}:\d{2}$/),
      roomNo: z.string().optional(),
    });
    const data = schema.parse(req.body);
    if (data.endTime <= data.startTime) {
      throw new ConflictError('endTime must be after startTime');
    }

    const db = getDb();
    assertOrgScoped(db, 'academic_sessions', data.sessionId, req.tenantId!, 'Academic session');
    assertOrgScoped(db, 'academic_cohorts', data.cohortId, req.tenantId!, 'Cohort');
    assertOrgScoped(db, 'subjects', data.subjectId, req.tenantId!, 'Subject');
    assertOrgScoped(db, 'employees', data.teacherId, req.tenantId!, 'Teacher');
    const conflicts = db
      .prepare(
        `SELECT id, cohort_id, teacher_id, room_no
         FROM timetable_slots
         WHERE organization_id = ?
           AND session_id = ?
           AND day_of_week = ?
           AND NOT (end_time <= ? OR start_time >= ?)`,
      )
      .all(req.tenantId, data.sessionId, data.dayOfWeek, data.startTime, data.endTime) as Array<{
      id: string;
      cohort_id: string;
      teacher_id: string | null;
      room_no: string | null;
    }>;

    for (const c of conflicts) {
      if (c.cohort_id === data.cohortId) {
        throw new ConflictError('Timetable conflict: this class/semester already has a session at this time');
      }
      if (data.teacherId && c.teacher_id === data.teacherId) {
        throw new ConflictError('Timetable conflict: assigned teacher is already booked at this time');
      }
      if (data.roomNo && c.room_no && c.room_no.toLowerCase() === data.roomNo.trim().toLowerCase()) {
        throw new ConflictError(`Timetable conflict: room ${data.roomNo} is already occupied`);
      }
    }

    const id = uuidv4();
    db.prepare(`
      INSERT INTO timetable_slots (id, organization_id, session_id, cohort_id, subject_id, teacher_id, day_of_week, start_time, end_time, room_no)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, req.tenantId, data.sessionId, data.cohortId, data.subjectId, data.teacherId || null, data.dayOfWeek, data.startTime, data.endTime, data.roomNo?.trim() || null);

    res.status(201).json({ item: db.prepare('SELECT * FROM timetable_slots WHERE id = ?').get(id) });
  }),
);

academicsRouter.delete(
  '/timetable/:id',
  requirePermission('academics.manage', 'timetable.manage'),
  asyncHandler((req, res) => {
    const info = getDb()
      .prepare('DELETE FROM timetable_slots WHERE id = ? AND organization_id = ?')
      .run(req.params.id, req.tenantId);
    if (info.changes === 0) throw new NotFoundError('Timetable slot not found');
    res.json({ deleted: true });
  }),
);
