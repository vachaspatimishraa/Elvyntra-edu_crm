import { Router } from 'express';
import { isAdminRole, userHasPermission } from '../config/permissions.js';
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
    const user = req.user!;
    const isAdmin = isAdminRole(user.role);
    const hasAny = (...perms: string[]) => isAdmin || perms.some((p) => userHasPermission(user, p));

    const canStudents = hasAny('students.view', 'students.manage');
    const canAdmissions = hasAny('leads.view', 'leads.manage', 'admissions.view', 'admissions.manage');
    const canEmployees = hasAny('employees.view', 'employees.manage', 'leaves.view', 'leaves.approve');
    const canFees = hasAny('fees.view', 'fees.structures.manage', 'fees.invoices.manage', 'fees.payments.collect');
    const canDocs = hasAny(
      'students.documents.view',
      'students.documents.manage',
      'students.documents.verify',
      'employees.documents.view',
      'employees.documents.manage',
      'employees.documents.verify',
    );
    const canStudentAtt = hasAny('attendance.students.view', 'attendance.students.mark');
    const canEmployeeAtt = hasAny('attendance.employees.view', 'attendance.employees.manage');
    const today = new Date().toISOString().slice(0, 10);

    const activeStudents = canStudents
      ? (db.prepare("SELECT COUNT(*) AS total FROM students WHERE organization_id = ? AND status = 'active'").get(orgId) as { total: number }).total
      : null;

    const activeEmployees = canEmployees
      ? (
          db
            .prepare("SELECT COUNT(*) AS total FROM employees WHERE organization_id = ? AND employment_status IN ('active', 'on_leave')")
            .get(orgId) as { total: number }
        ).total
      : null;

    const feeTotals = canFees
      ? (db
          .prepare(
            `SELECT COALESCE(SUM(total_amount - discount_amount + fine_amount), 0) AS total_billed,
                    COALESCE(SUM(paid_amount), 0) AS total_collected,
                    COALESCE(SUM(CASE WHEN status != 'waived' THEN (total_amount - discount_amount + fine_amount - paid_amount) ELSE 0 END), 0) AS total_pending
             FROM fee_invoices WHERE organization_id = ?`,
          )
          .get(orgId) as { total_billed: number; total_collected: number; total_pending: number })
      : null;

    const inquiries = canAdmissions
      ? (db
          .prepare(
            `SELECT stage, COUNT(*) AS cnt
             FROM admission_inquiries
             WHERE organization_id = ?
             GROUP BY stage`,
          )
          .all(orgId) as Array<{ stage: string; cnt: number }>)
      : [];

    const pendingDocs = canDocs
      ? (db
          .prepare("SELECT COUNT(*) AS total FROM documents WHERE organization_id = ? AND verification_status = 'pending'")
          .get(orgId) as { total: number }).total
      : null;

    const pendingLeaves = canEmployees
      ? (db
          .prepare("SELECT COUNT(*) AS total FROM leave_requests WHERE organization_id = ? AND status = 'pending'")
          .get(orgId) as { total: number }).total
      : null;

    const studentAttToday = canStudentAtt
      ? (db
          .prepare(
            `SELECT COUNT(*) AS marked,
                    SUM(CASE WHEN status IN ('present', 'late') THEN 1 ELSE 0 END) AS present
             FROM student_attendance WHERE organization_id = ? AND attendance_date = ?`,
          )
          .get(orgId, today) as { marked: number; present: number | null })
      : null;

    const empAttToday = canEmployeeAtt
      ? (db
          .prepare(
            `SELECT COUNT(*) AS marked,
                    SUM(CASE WHEN status IN ('present', 'late') THEN 1 ELSE 0 END) AS present
             FROM employee_attendance WHERE organization_id = ? AND attendance_date = ?`,
          )
          .get(orgId, today) as { marked: number; present: number | null })
      : null;

    const openInquiries = canAdmissions
      ? inquiries.filter((i) => i.stage !== 'enrolled' && i.stage !== 'lost').reduce((acc, i) => acc + i.cnt, 0)
      : null;

    res.json({
      visibility: {
        students: canStudents,
        admissions: canAdmissions,
        employees: canEmployees,
        fees: canFees,
        documents: canDocs,
        studentAttendance: canStudentAtt,
        employeeAttendance: canEmployeeAtt,
      },
      kpis: {
        activeStudents,
        activeEmployees,
        feeBilled: feeTotals ? feeTotals.total_billed : null,
        feeCollected: feeTotals ? feeTotals.total_collected : null,
        feePending: feeTotals ? feeTotals.total_pending : null,
        openInquiries,
        pendingDocuments: pendingDocs,
        pendingLeaves,
        studentAttendanceToday: studentAttToday
          ? { marked: studentAttToday.marked, present: studentAttToday.present || 0 }
          : null,
        employeeAttendanceToday: empAttToday
          ? { marked: empAttToday.marked, present: empAttToday.present || 0 }
          : null,
      },
      admissionFunnel: inquiries,
    });
  }),
);
