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

export const studentsRouter = Router();
studentsRouter.use(requireAuth, requireTenant);

const studentSchema = z.object({
  branchId: z.string().optional(),
  sessionId: z.string().optional(),
  programId: z.string().optional(),
  cohortId: z.string().optional(),
  academicYear: z.string().optional(),
  semester: z.string().optional(),
  admissionNo: z.string().optional(),
  rollNo: z.string().optional(),
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  dob: z.string().optional(),
  gender: z.string().optional(),
  bloodGroup: z.string().optional(),
  govIdNumber: z.string().optional(),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  postalCode: z.string().optional(),
  previousInstitution: z.string().optional(),
  previousScore: z.string().optional(),
  admissionDate: z.string().optional(),
  status: z.enum(['active', 'alumni', 'transferred', 'suspended']).optional(),
  guardianName: z.string().optional(),
  guardianRelation: z.string().optional(),
  guardianPhone: z.string().optional(),
  guardianEmail: z.string().email().optional().or(z.literal('')),
});

studentsRouter.get(
  '/',
  asyncHandler((req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : null;
    const cohortId = typeof req.query.cohortId === 'string' ? req.query.cohortId : null;
    const programId = typeof req.query.programId === 'string' ? req.query.programId : null;
    const status = typeof req.query.status === 'string' ? req.query.status : null;

    const params: unknown[] = [req.tenantId];
    let sql = `
      SELECT s.*, p.name AS program_name, c.name AS cohort_name, b.name AS branch_name, ses.name AS session_name,
             (SELECT COUNT(*) FROM documents d WHERE d.entity_type = 'student' AND d.entity_id = s.id AND d.verification_status = 'verified') AS verified_docs_count,
             (SELECT COUNT(*) FROM documents d WHERE d.entity_type = 'student' AND d.entity_id = s.id) AS total_docs_count,
             (SELECT COALESCE(SUM(total_amount - discount_amount + fine_amount - paid_amount), 0)
              FROM fee_invoices i WHERE i.student_id = s.id AND i.status != 'waived') AS pending_fee_balance
      FROM students s
      LEFT JOIN academic_programs p ON p.id = s.program_id
      LEFT JOIN academic_cohorts c ON c.id = s.cohort_id
      LEFT JOIN branches b ON b.id = s.branch_id
      LEFT JOIN academic_sessions ses ON ses.id = s.session_id
      WHERE s.organization_id = ?
    `;
    if (cohortId) {
      sql += ' AND s.cohort_id = ?';
      params.push(cohortId);
    }
    if (programId) {
      sql += ' AND s.program_id = ?';
      params.push(programId);
    }
    if (status) {
      sql += ' AND s.status = ?';
      params.push(status);
    }
    if (search) {
      sql += ' AND (s.first_name LIKE ? OR s.last_name LIKE ? OR s.admission_no LIKE ? OR s.phone LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    sql += ' ORDER BY s.created_at DESC';
    res.json({ items: getDb().prepare(sql).all(...params) });
  }),
);

studentsRouter.get(
  '/:id',
  asyncHandler((req, res) => {
    const db = getDb();
    const student = db
      .prepare(
        `SELECT s.*, p.name AS program_name, c.name AS cohort_name, b.name AS branch_name, ses.name AS session_name
         FROM students s
         LEFT JOIN academic_programs p ON p.id = s.program_id
         LEFT JOIN academic_cohorts c ON c.id = s.cohort_id
         LEFT JOIN branches b ON b.id = s.branch_id
         LEFT JOIN academic_sessions ses ON ses.id = s.session_id
         WHERE s.id = ? AND s.organization_id = ?`,
      )
      .get(req.params.id, req.tenantId);

    if (!student) throw new NotFoundError('Student not found');

    const guardians = db
      .prepare('SELECT * FROM student_guardians WHERE student_id = ? AND organization_id = ? ORDER BY is_primary DESC')
      .all(req.params.id, req.tenantId);

    const documents = db
      .prepare("SELECT * FROM documents WHERE entity_type = 'student' AND entity_id = ? AND organization_id = ? ORDER BY created_at DESC")
      .all(req.params.id, req.tenantId);

    const invoices = db
      .prepare('SELECT * FROM fee_invoices WHERE student_id = ? AND organization_id = ? ORDER BY created_at DESC')
      .all(req.params.id, req.tenantId);

    const payments = db
      .prepare('SELECT * FROM fee_payments WHERE student_id = ? AND organization_id = ? ORDER BY paid_at DESC')
      .all(req.params.id, req.tenantId);

    const attendanceSummary = db
      .prepare(
        `SELECT COUNT(*) AS total_days,
                SUM(CASE WHEN status IN ('present', 'late') THEN 1 ELSE 0 END) AS attended_days,
                SUM(CASE WHEN status = 'absent' THEN 1 ELSE 0 END) AS absent_days
         FROM student_attendance
         WHERE student_id = ? AND organization_id = ?`,
      )
      .get(req.params.id, req.tenantId);

    const examMarks = db
      .prepare(
        `SELECT em.*, ex.name AS exam_name, sub.name AS subject_name, sub.code AS subject_code, es.max_marks, es.passing_marks
         FROM exam_marks em
         JOIN exams ex ON ex.id = em.exam_id
         JOIN subjects sub ON sub.id = em.subject_id
         LEFT JOIN exam_subjects es ON es.exam_id = em.exam_id AND es.subject_id = em.subject_id
         WHERE em.student_id = ? AND em.organization_id = ?
         ORDER BY ex.start_date DESC`,
      )
      .all(req.params.id, req.tenantId);

    const certificates = db
      .prepare('SELECT * FROM certificates WHERE student_id = ? AND organization_id = ? ORDER BY created_at DESC')
      .all(req.params.id, req.tenantId);

    res.json({
      student,
      guardians,
      documents,
      invoices,
      payments,
      attendanceSummary,
      examMarks,
      certificates,
    });
  }),
);

studentsRouter.post(
  '/',
  requirePermission('students.manage'),
  asyncHandler((req, res) => {
    const data = studentSchema.parse(req.body);
    const id = uuidv4();
    withTransaction((db) => {
      const admissionNo = data.admissionNo?.trim() || nextSequenceNo(db, 'students', 'admission_no', req.tenantId!, 'ADM');
      db.prepare(`
        INSERT INTO students (
          id, organization_id, branch_id, session_id, program_id, cohort_id,
          academic_year, semester, admission_no, roll_no, first_name, last_name, dob, gender, blood_group,
          gov_id_number, email, phone, address, city, state, postal_code,
          previous_institution, previous_score, admission_date, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        req.tenantId,
        data.branchId || null,
        data.sessionId || null,
        data.programId || null,
        data.cohortId || null,
        data.academicYear || null,
        data.semester || null,
        admissionNo,
        data.rollNo || null,
        data.firstName.trim(),
        data.lastName.trim(),
        data.dob || null,
        data.gender || null,
        data.bloodGroup || null,
        data.govIdNumber || null,
        data.email || null,
        data.phone || null,
        data.address || null,
        data.city || null,
        data.state || null,
        data.postalCode || null,
        data.previousInstitution || null,
        data.previousScore || null,
        data.admissionDate || new Date().toISOString().slice(0, 10),
        data.status || 'active',
      );

      if (data.guardianName && data.guardianPhone) {
        db.prepare(`
          INSERT INTO student_guardians (id, organization_id, student_id, full_name, relation, phone, email, is_primary)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1)
        `).run(uuidv4(), req.tenantId, id, data.guardianName.trim(), data.guardianRelation || 'Guardian', data.guardianPhone.trim(), data.guardianEmail || null);
      }
    });
    res.status(201).json({ item: getDb().prepare('SELECT * FROM students WHERE id = ?').get(id) });
  }),
);

studentsRouter.patch(
  '/:id',
  requirePermission('students.manage'),
  asyncHandler((req, res) => {
    const data = studentSchema.partial().parse(req.body);
    const db = getDb();
    const existing = db.prepare('SELECT id FROM students WHERE id = ? AND organization_id = ?').get(req.params.id, req.tenantId);
    if (!existing) throw new NotFoundError('Student not found');

    db.prepare(`
      UPDATE students SET
        branch_id = COALESCE(?, branch_id),
        session_id = COALESCE(?, session_id),
        program_id = COALESCE(?, program_id),
        cohort_id = COALESCE(?, cohort_id),
        academic_year = COALESCE(?, academic_year),
        semester = COALESCE(?, semester),
        admission_no = COALESCE(?, admission_no),
        roll_no = COALESCE(?, roll_no),
        first_name = COALESCE(?, first_name),
        last_name = COALESCE(?, last_name),
        dob = COALESCE(?, dob),
        gender = COALESCE(?, gender),
        blood_group = COALESCE(?, blood_group),
        gov_id_number = COALESCE(?, gov_id_number),
        email = COALESCE(?, email),
        phone = COALESCE(?, phone),
        address = COALESCE(?, address),
        city = COALESCE(?, city),
        state = COALESCE(?, state),
        postal_code = COALESCE(?, postal_code),
        previous_institution = COALESCE(?, previous_institution),
        previous_score = COALESCE(?, previous_score),
        admission_date = COALESCE(?, admission_date),
        status = COALESCE(?, status)
      WHERE id = ? AND organization_id = ?
    `).run(
      data.branchId ?? null,
      data.sessionId ?? null,
      data.programId ?? null,
      data.cohortId ?? null,
      data.academicYear ?? null,
      data.semester ?? null,
      data.admissionNo?.trim() || null,
      data.rollNo ?? null,
      data.firstName ?? null,
      data.lastName ?? null,
      data.dob ?? null,
      data.gender ?? null,
      data.bloodGroup ?? null,
      data.govIdNumber ?? null,
      data.email ?? null,
      data.phone ?? null,
      data.address ?? null,
      data.city ?? null,
      data.state ?? null,
      data.postalCode ?? null,
      data.previousInstitution ?? null,
      data.previousScore ?? null,
      data.admissionDate ?? null,
      data.status ?? null,
      req.params.id,
      req.tenantId,
    );
    res.json({ item: db.prepare('SELECT * FROM students WHERE id = ?').get(req.params.id) });
  }),
);

studentsRouter.post(
  '/:id/guardians',
  requirePermission('students.manage'),
  asyncHandler((req, res) => {
    const schema = z.object({
      fullName: z.string().min(2),
      relation: z.string().min(2),
      phone: z.string().min(6),
      email: z.string().email().optional().or(z.literal('')),
      occupation: z.string().optional(),
      isPrimary: z.boolean().optional(),
    });
    const data = schema.parse(req.body);
    const db = getDb();
    const student = db.prepare('SELECT id FROM students WHERE id = ? AND organization_id = ?').get(req.params.id, req.tenantId);
    if (!student) throw new NotFoundError('Student not found');
    const id = uuidv4();
    db.prepare(`
      INSERT INTO student_guardians (id, organization_id, student_id, full_name, relation, phone, email, occupation, is_primary)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, req.tenantId, req.params.id, data.fullName.trim(), data.relation.trim(), data.phone.trim(), data.email || null, data.occupation || null, data.isPrimary ? 1 : 0);
    res.status(201).json({ item: db.prepare('SELECT * FROM student_guardians WHERE id = ?').get(id) });
  }),
);

studentsRouter.delete(
  '/:id',
  requirePermission('students.manage'),
  asyncHandler((req, res) => {
    const deleted = withTransaction((db) => {
      db.prepare("DELETE FROM documents WHERE entity_type = 'student' AND entity_id = ? AND organization_id = ?").run(
        req.params.id,
        req.tenantId,
      );
      const info = db.prepare('DELETE FROM students WHERE id = ? AND organization_id = ?').run(req.params.id, req.tenantId);
      return info.changes;
    });
    if (deleted === 0) throw new NotFoundError('Student not found');
    res.json({ deleted: true });
  }),
);
