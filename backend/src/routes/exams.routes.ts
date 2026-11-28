import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import { requireTenant } from '../middleware/tenant.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { NotFoundError } from '../utils/errors.js';
import { nextSequenceNo } from '../utils/validation.js';

export const examsRouter = Router();
examsRouter.use(requireAuth, requireTenant);

function computeGrade(marks: number, maxMarks: number, passingMarks: number, isAbsent: boolean): string {
  if (isAbsent) return 'AB';
  if (marks < passingMarks) return 'F';
  const pct = maxMarks > 0 ? (marks / maxMarks) * 100 : 0;
  if (pct >= 90) return 'A+';
  if (pct >= 80) return 'A';
  if (pct >= 70) return 'B+';
  if (pct >= 60) return 'B';
  if (pct >= 50) return 'C';
  return 'D';
}

examsRouter.get(
  '/',
  asyncHandler((req, res) => {
    const db = getDb();
    const exams = db
      .prepare(
        `SELECT ex.*, c.name AS cohort_name, p.name AS program_name, ses.name AS session_name
         FROM exams ex
         JOIN academic_cohorts c ON c.id = ex.cohort_id
         JOIN academic_programs p ON p.id = c.program_id
         JOIN academic_sessions ses ON ses.id = ex.session_id
         WHERE ex.organization_id = ?
         ORDER BY ex.start_date DESC`,
      )
      .all(req.tenantId) as Array<Record<string, unknown>>;

    const subStmt = db.prepare(`
      SELECT es.*, sub.name AS subject_name, sub.code AS subject_code
      FROM exam_subjects es
      JOIN subjects sub ON sub.id = es.subject_id
      WHERE es.exam_id = ?
      ORDER BY es.exam_date ASC
    `);
    for (const ex of exams) {
      ex.subjects = subStmt.all(ex.id);
    }
    res.json({ items: exams });
  }),
);

examsRouter.post(
  '/',
  requirePermission('exams.manage'),
  asyncHandler((req, res) => {
    const schema = z.object({
      sessionId: z.string().min(1),
      cohortId: z.string().min(1),
      name: z.string().min(2),
      examType: z.enum(['unit_test', 'mid_term', 'final', 'practical']),
      startDate: z.string().min(8),
      endDate: z.string().min(8),
      subjects: z
        .array(
          z.object({
            subjectId: z.string().min(1),
            examDate: z.string().min(8),
            maxMarks: z.number().positive(),
            passingMarks: z.number().nonnegative(),
          }),
        )
        .min(1),
    });
    const data = schema.parse(req.body);
    const id = uuidv4();

    withTransaction((db) => {
      db.prepare(`
        INSERT INTO exams (id, organization_id, session_id, cohort_id, name, exam_type, start_date, end_date)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, req.tenantId, data.sessionId, data.cohortId, data.name.trim(), data.examType, data.startDate, data.endDate);

      const insSub = db.prepare(`
        INSERT INTO exam_subjects (id, exam_id, subject_id, exam_date, max_marks, passing_marks)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const s of data.subjects) {
        insSub.run(uuidv4(), id, s.subjectId, s.examDate, s.maxMarks, s.passingMarks);
      }
    });

    res.status(201).json({ item: getDb().prepare('SELECT * FROM exams WHERE id = ?').get(id) });
  }),
);

examsRouter.get(
  '/:examId/marks',
  requirePermission('exams.view', 'exams.marks.enter'),
  asyncHandler((req, res) => {
    const subjectId = String(req.query.subjectId || '');
    const db = getDb();
    const exam = db
      .prepare('SELECT * FROM exams WHERE id = ? AND organization_id = ?')
      .get(req.params.examId, req.tenantId) as { id: string; cohort_id: string } | undefined;
    if (!exam) throw new NotFoundError('Exam not found');

    const items = db
      .prepare(
        `SELECT s.id AS student_id, s.admission_no, s.roll_no, s.first_name || ' ' || s.last_name AS student_name,
                em.marks_obtained, em.is_absent, em.grade, em.remarks
         FROM students s
         LEFT JOIN exam_marks em
           ON em.student_id = s.id
          AND em.exam_id = ?
          AND em.subject_id = ?
         WHERE s.organization_id = ? AND s.cohort_id = ? AND s.status = 'active'
         ORDER BY s.roll_no ASC, s.first_name ASC`,
      )
      .all(exam.id, subjectId, req.tenantId, exam.cohort_id);

    res.json({ items });
  }),
);

examsRouter.post(
  '/:examId/marks/bulk',
  requirePermission('exams.view', 'exams.marks.enter'),
  asyncHandler((req, res) => {
    const schema = z.object({
      subjectId: z.string().min(1),
      entries: z
        .array(
          z.object({
            studentId: z.string().min(1),
            marksObtained: z.number().nonnegative(),
            isAbsent: z.boolean().optional(),
            remarks: z.string().optional(),
          }),
        )
        .min(1),
    });
    const data = schema.parse(req.body);

    const saved = withTransaction((db) => {
      const es = db
        .prepare(
          `SELECT es.max_marks, es.passing_marks
           FROM exam_subjects es
           JOIN exams ex ON ex.id = es.exam_id
           WHERE es.exam_id = ? AND es.subject_id = ? AND ex.organization_id = ?`,
        )
        .get(req.params.examId, data.subjectId, req.tenantId) as
        | { max_marks: number; passing_marks: number }
        | undefined;
      if (!es) throw new NotFoundError('Exam subject schedule not found');

      const stmt = db.prepare(`
        INSERT INTO exam_marks (
          id, organization_id, exam_id, subject_id, student_id, marks_obtained, is_absent, grade, remarks, entered_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT (exam_id, subject_id, student_id)
        DO UPDATE SET
          marks_obtained = excluded.marks_obtained,
          is_absent = excluded.is_absent,
          grade = excluded.grade,
          remarks = excluded.remarks,
          entered_by = excluded.entered_by,
          updated_at = datetime('now')
      `);

      for (const e of data.entries) {
        const isAbsent = Boolean(e.isAbsent);
        const marks = isAbsent ? 0 : Math.min(e.marksObtained, es.max_marks);
        const grade = computeGrade(marks, es.max_marks, es.passing_marks, isAbsent);
        stmt.run(
          uuidv4(),
          req.tenantId,
          req.params.examId,
          data.subjectId,
          e.studentId,
          marks,
          isAbsent ? 1 : 0,
          grade,
          e.remarks || null,
          req.user!.id,
        );
      }
      return data.entries.length;
    });

    res.status(201).json({ savedCount: saved });
  }),
);

examsRouter.get(
  '/report-card',
  asyncHandler((req, res) => {
    const examId = String(req.query.examId || '');
    const studentId = String(req.query.studentId || '');
    const db = getDb();

    const exam = db.prepare('SELECT * FROM exams WHERE id = ? AND organization_id = ?').get(examId, req.tenantId);
    const student = db
      .prepare(
        `SELECT s.*, p.name AS program_name, c.name AS cohort_name
         FROM students s
         LEFT JOIN academic_programs p ON p.id = s.program_id
         LEFT JOIN academic_cohorts c ON c.id = s.cohort_id
         WHERE s.id = ? AND s.organization_id = ?`,
      )
      .get(studentId, req.tenantId);
    if (!exam || !student) throw new NotFoundError('Exam or student not found');

    const subjects = db
      .prepare(
        `SELECT sub.name AS subject_name, sub.code AS subject_code,
                es.max_marks, es.passing_marks,
                COALESCE(em.marks_obtained, 0) AS marks_obtained,
                COALESCE(em.is_absent, 0) AS is_absent,
                COALESCE(em.grade, '-') AS grade
         FROM exam_subjects es
         JOIN subjects sub ON sub.id = es.subject_id
         LEFT JOIN exam_marks em ON em.exam_id = es.exam_id AND em.subject_id = es.subject_id AND em.student_id = ?
         WHERE es.exam_id = ?`,
      )
      .all(studentId, examId) as Array<{ max_marks: number; marks_obtained: number; passing_marks: number; is_absent: number }>;

    const totalMax = subjects.reduce((a, b) => a + b.max_marks, 0);
    const totalObtained = subjects.reduce((a, b) => a + b.marks_obtained, 0);
    const percentage = totalMax > 0 ? Math.round((totalObtained / totalMax) * 1000) / 10 : 0;
    const passed = subjects.every((s) => !s.is_absent && s.marks_obtained >= s.passing_marks);

    res.json({
      exam,
      student,
      subjects,
      summary: { totalMax, totalObtained, percentage, result: passed ? 'PASS' : 'NEEDS IMPROVEMENT' },
    });
  }),
);

// Certificates (TC, Bonafide, Character, Completion)
examsRouter.get(
  '/certificates',
  asyncHandler((req, res) => {
    const items = getDb()
      .prepare(
        `SELECT cert.*, s.first_name || ' ' || s.last_name AS student_name, s.admission_no,
                p.name AS program_name, c.name AS cohort_name,
                u.full_name AS issued_by_name
         FROM certificates cert
         JOIN students s ON s.id = cert.student_id
         LEFT JOIN academic_programs p ON p.id = s.program_id
         LEFT JOIN academic_cohorts c ON c.id = s.cohort_id
         LEFT JOIN users u ON u.id = cert.issued_by
         WHERE cert.organization_id = ?
         ORDER BY cert.created_at DESC`,
      )
      .all(req.tenantId);
    res.json({ items });
  }),
);

examsRouter.post(
  '/certificates',
  requirePermission('certificates.issue'),
  asyncHandler((req, res) => {
    const schema = z.object({
      studentId: z.string().min(1),
      certType: z.enum(['transfer', 'bonafide', 'character', 'completion']),
      issueDate: z.string().optional(),
      purpose: z.string().optional(),
      remarks: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const db = getDb();
    const stu = db.prepare('SELECT id FROM students WHERE id = ? AND organization_id = ?').get(data.studentId, req.tenantId);
    if (!stu) throw new NotFoundError('Student not found');

    const id = uuidv4();
    const certNo = nextSequenceNo(db, 'certificates', 'certificate_no', req.tenantId!, 'CERT');
    db.prepare(`
      INSERT INTO certificates (id, organization_id, student_id, cert_type, certificate_no, issue_date, purpose, remarks, issued_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, req.tenantId, data.studentId, data.certType, certNo, data.issueDate || new Date().toISOString().slice(0, 10), data.purpose || null, data.remarks || null, req.user!.id);

    res.status(201).json({ item: db.prepare('SELECT * FROM certificates WHERE id = ?').get(id) });
  }),
);
