import { Router } from 'express';
import { getDb } from '../db/connection.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenant } from '../middleware/tenant.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth, requireTenant);

dashboardRouter.get(
  '/summary',
  asyncHandler((req, res) => {
    const db = getDb();
    const orgId = req.tenantId!;
    const today = new Date().toISOString().slice(0, 10);

    const students = db
      .prepare("SELECT COUNT(*) AS total FROM students WHERE organization_id = ? AND status = 'active'")
      .get(orgId) as { total: number };

    const employees = db
      .prepare("SELECT COUNT(*) AS total FROM employees WHERE organization_id = ? AND employment_status IN ('active', 'on_leave')")
      .get(orgId) as { total: number };

    const feeTotals = db
      .prepare(
        `SELECT COALESCE(SUM(total_amount - discount_amount + fine_amount), 0) AS total_billed,
                COALESCE(SUM(paid_amount), 0) AS total_collected,
                COALESCE(SUM(CASE WHEN status != 'waived' THEN (total_amount - discount_amount + fine_amount - paid_amount) ELSE 0 END), 0) AS total_pending
         FROM fee_invoices WHERE organization_id = ?`,
      )
      .get(orgId) as { total_billed: number; total_collected: number; total_pending: number };

    const inquiries = db
      .prepare(
        `SELECT stage, COUNT(*) AS cnt
         FROM admission_inquiries
         WHERE organization_id = ?
         GROUP BY stage`,
      )
      .all(orgId) as Array<{ stage: string; cnt: number }>;

    const pendingDocs = db
      .prepare("SELECT COUNT(*) AS total FROM documents WHERE organization_id = ? AND verification_status = 'pending'")
      .get(orgId) as { total: number };

    const pendingLeaves = db
      .prepare("SELECT COUNT(*) AS total FROM leave_requests WHERE organization_id = ? AND status = 'pending'")
      .get(orgId) as { total: number };

    const studentAttToday = db
      .prepare(
        `SELECT COUNT(*) AS marked,
                SUM(CASE WHEN status IN ('present', 'late') THEN 1 ELSE 0 END) AS present
         FROM student_attendance WHERE organization_id = ? AND attendance_date = ?`,
      )
      .get(orgId, today) as { marked: number; present: number | null };

    const empAttToday = db
      .prepare(
        `SELECT COUNT(*) AS marked,
                SUM(CASE WHEN status IN ('present', 'late') THEN 1 ELSE 0 END) AS present
         FROM employee_attendance WHERE organization_id = ? AND attendance_date = ?`,
      )
      .get(orgId, today) as { marked: number; present: number | null };

    const openInquiries = inquiries
      .filter((i) => i.stage !== 'enrolled' && i.stage !== 'lost')
      .reduce((acc, i) => acc + i.cnt, 0);

    res.json({
      kpis: {
        activeStudents: students.total,
        activeEmployees: employees.total,
        feeBilled: feeTotals.total_billed,
        feeCollected: feeTotals.total_collected,
        feePending: feeTotals.total_pending,
        openInquiries,
        pendingDocuments: pendingDocs.total,
        pendingLeaves: pendingLeaves.total,
        studentAttendanceToday: {
          marked: studentAttToday.marked,
          present: studentAttToday.present || 0,
        },
        employeeAttendanceToday: {
          marked: empAttToday.marked,
          present: empAttToday.present || 0,
        },
      },
      admissionFunnel: inquiries,
    });
  }),
);
