import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { userHasPermission } from '../config/permissions.js';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import { requireTenant } from '../middleware/tenant.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../utils/errors.js';
import { assertOrgScoped, roundMoney } from '../utils/validation.js';

export const hrRouter = Router();
hrRouter.use(requireAuth, requireTenant);

function enumerateDates(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const cur = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(cur.getTime()) || Number.isNaN(end.getTime()) || end < cur) {
    return dates;
  }
  while (cur <= end && dates.length < 366) {
    dates.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return dates;
}

// Leave Types
hrRouter.get(
  '/leave-types',
  requirePermission('leaves.view', 'leaves.apply', 'leaves.approve'),
  asyncHandler((req, res) => {
    const items = getDb()
      .prepare('SELECT * FROM leave_types WHERE organization_id = ? ORDER BY name ASC')
      .all(req.tenantId);
    res.json({ items });
  }),
);

hrRouter.post(
  '/leave-types',
  requirePermission('leaves.approve'),
  asyncHandler((req, res) => {
    const schema = z.object({
      name: z.string().min(2),
      code: z.string().min(1),
      annualQuota: z.number().int().nonnegative(),
      isPaid: z.boolean().optional(),
    });
    const data = schema.parse(req.body);
    const id = uuidv4();
    getDb()
      .prepare('INSERT INTO leave_types (id, organization_id, name, code, annual_quota, is_paid) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, req.tenantId, data.name.trim(), data.code.trim().toUpperCase(), data.annualQuota, data.isPaid === false ? 0 : 1);
    res.status(201).json({ item: getDb().prepare('SELECT * FROM leave_types WHERE id = ?').get(id) });
  }),
);

hrRouter.delete(
  '/leave-types/:id',
  requirePermission('leaves.approve'),
  asyncHandler((req, res) => {
    const db = getDb();
    const existing = db
      .prepare('SELECT id FROM leave_types WHERE id = ? AND organization_id = ?')
      .get(req.params.id, req.tenantId);
    if (!existing) throw new NotFoundError('Leave type not found');

    const hasRequest = db
      .prepare('SELECT id FROM leave_requests WHERE leave_type_id = ? AND organization_id = ? LIMIT 1')
      .get(req.params.id, req.tenantId);
    const hasBalance = db
      .prepare('SELECT id FROM leave_balances WHERE leave_type_id = ? AND organization_id = ? LIMIT 1')
      .get(req.params.id, req.tenantId);
    if (hasRequest || hasBalance) {
      throw new AppError(
        'Cannot delete leave type while leave requests or balances reference it',
        409,
        'LEAVE_TYPE_IN_USE',
      );
    }

    db.prepare('DELETE FROM leave_types WHERE id = ? AND organization_id = ?').run(req.params.id, req.tenantId);
    res.json({ deleted: true });
  }),
);

// Leave Balances
hrRouter.get(
  '/leave-balances',
  requirePermission('leaves.view', 'leaves.apply', 'leaves.approve'),
  asyncHandler((req, res) => {
    const db = getDb();
    const year = Number(req.query.year || new Date().getFullYear());
    const canApprove = userHasPermission(req.user!, 'leaves.approve');

    const leaveTypes = db
      .prepare('SELECT id, name, code, annual_quota, is_paid FROM leave_types WHERE organization_id = ? ORDER BY name ASC')
      .all(req.tenantId) as Array<{ id: string; name: string; code: string; annual_quota: number; is_paid: number }>;

    const empSql = canApprove
      ? `SELECT id, employee_code, first_name || ' ' || last_name AS employee_name, department, designation
         FROM employees WHERE organization_id = ? AND employment_status IN ('active', 'on_leave')
         ORDER BY first_name ASC`
      : `SELECT id, employee_code, first_name || ' ' || last_name AS employee_name, department, designation
         FROM employees WHERE organization_id = ? AND user_id = ?`;

    const emps = (canApprove ? db.prepare(empSql).all(req.tenantId) : db.prepare(empSql).all(req.tenantId, req.user!.id)) as Array<{
      id: string;
      employee_code: string;
      employee_name: string;
      department: string;
      designation: string;
    }>;

    const balRows = db
      .prepare(
        `SELECT employee_id, leave_type_id, COALESCE(used_days, 0) AS used_days, allocated_days
         FROM leave_balances WHERE organization_id = ? AND year = ?`,
      )
      .all(req.tenantId, year) as Array<{
      employee_id: string;
      leave_type_id: string;
      used_days: number;
      allocated_days: number;
    }>;
    const balMap = new Map<string, { used_days: number; allocated_days: number }>();
    for (const r of balRows) {
      balMap.set(`${r.employee_id}:${r.leave_type_id}`, r);
    }

    const items = emps.map((emp) => {
      const balances = leaveTypes.map((lt) => {
        const row = balMap.get(`${emp.id}:${lt.id}`);
        const allocated = row?.allocated_days ?? lt.annual_quota;
        const used = row?.used_days ?? 0;
        return {
          leave_type_id: lt.id,
          leave_type_name: lt.name,
          code: lt.code,
          is_paid: lt.is_paid,
          allocated_days: allocated,
          used_days: used,
          remaining_days: Math.max(0, allocated - used),
        };
      });
      return { ...emp, year, balances };
    });

    res.json({ items, year });
  }),
);

// Leave Requests
hrRouter.get(
  '/leaves',
  requirePermission('leaves.view', 'leaves.apply', 'leaves.approve'),
  asyncHandler((req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const params: unknown[] = [req.tenantId];
    let sql = `
      SELECT lr.*, e.first_name || ' ' || e.last_name AS employee_name, e.employee_code, e.department,
             lt.name AS leave_type_name, lt.is_paid,
             u.full_name AS reviewed_by_name
      FROM leave_requests lr
      JOIN employees e ON e.id = lr.employee_id
      JOIN leave_types lt ON lt.id = lr.leave_type_id
      LEFT JOIN users u ON u.id = lr.reviewed_by
      WHERE lr.organization_id = ?
    `;
    if (!userHasPermission(req.user!, 'leaves.approve')) {
      sql += ' AND e.user_id = ?';
      params.push(req.user!.id);
    }
    if (status) {
      sql += ' AND lr.status = ?';
      params.push(status);
    }
    sql += ' ORDER BY lr.created_at DESC';
    res.json({ items: getDb().prepare(sql).all(...params) });
  }),
);

hrRouter.post(
  '/leaves',
  requirePermission('leaves.apply', 'leaves.approve'),
  asyncHandler((req, res) => {
    const schema = z.object({
      employeeId: z.string().optional(),
      leaveTypeId: z.string().min(1),
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      daysCount: z.number().positive(),
      reason: z.string().min(2),
    });
    const data = schema.parse(req.body);
    if (data.endDate < data.startDate) {
      throw new AppError('endDate cannot be before startDate', 400, 'INVALID_DATE_RANGE');
    }

    const spanDays = enumerateDates(data.startDate, data.endDate).length;
    if (spanDays === 0) {
      throw new AppError('Invalid leave date range', 400, 'INVALID_DATE_RANGE');
    }
    const minDays = spanDays === 1 ? 0.5 : Math.max(1, spanDays * 0.5);
    if (data.daysCount > spanDays || data.daysCount < minDays) {
      throw new AppError(
        `daysCount (${data.daysCount}) must be between ${minDays} and ${spanDays} for the selected date range`,
        400,
        'INVALID_DAYS_COUNT',
      );
    }

    const db = getDb();
    const leaveType = db
      .prepare('SELECT id, annual_quota, is_paid FROM leave_types WHERE id = ? AND organization_id = ?')
      .get(data.leaveTypeId, req.tenantId) as { id: string; annual_quota: number; is_paid: number } | undefined;
    if (!leaveType) {
      throw new NotFoundError('Leave type not found in this organization');
    }

    const canApprove = userHasPermission(req.user!, 'leaves.approve');
    let empId = data.employeeId;
    if (empId) {
      const target = db
        .prepare('SELECT id, user_id FROM employees WHERE id = ? AND organization_id = ?')
        .get(empId, req.tenantId) as { id: string; user_id: string | null } | undefined;
      if (!target) throw new NotFoundError('Employee not found in this organization');
      if (!canApprove && target.user_id !== req.user!.id) {
        throw new ForbiddenError('You can only submit leave requests for your own employee record');
      }
    } else {
      const emp = db
        .prepare('SELECT id FROM employees WHERE user_id = ? AND organization_id = ?')
        .get(req.user!.id, req.tenantId) as { id: string } | undefined;
      if (!emp) throw new NotFoundError('No linked employee profile found for current user');
      empId = emp.id;
    }

    const overlapping = db
      .prepare(
        `SELECT id, status, start_date, end_date FROM leave_requests
         WHERE organization_id = ? AND employee_id = ?
           AND status IN ('pending', 'approved')
           AND start_date <= ? AND end_date >= ?`,
      )
      .get(req.tenantId, empId, data.endDate, data.startDate) as
      | { id: string; status: string; start_date: string; end_date: string }
      | undefined;
    if (overlapping) {
      throw new AppError(
        `Overlapping ${overlapping.status} leave request already exists (${overlapping.start_date} to ${overlapping.end_date})`,
        409,
        'OVERLAPPING_LEAVE',
      );
    }

    if (leaveType.is_paid === 1) {
      const leaveYear = Number.parseInt(data.startDate.slice(0, 4), 10) || new Date().getFullYear();
      const bal = db
        .prepare(
          `SELECT allocated_days, used_days FROM leave_balances
           WHERE organization_id = ? AND employee_id = ? AND leave_type_id = ? AND year = ?`,
        )
        .get(req.tenantId, empId, data.leaveTypeId, leaveYear) as
        | { allocated_days: number; used_days: number }
        | undefined;
      const pendingRow = db
        .prepare(
          `SELECT COALESCE(SUM(days_count), 0) AS pending_days
           FROM leave_requests
           WHERE organization_id = ? AND employee_id = ? AND leave_type_id = ?
             AND status = 'pending' AND substr(start_date, 1, 4) = ?`,
        )
        .get(req.tenantId, empId, data.leaveTypeId, String(leaveYear)) as { pending_days: number };
      const allocated = bal?.allocated_days ?? leaveType.annual_quota;
      const used = (bal?.used_days ?? 0) + (pendingRow?.pending_days ?? 0);
      if (used + data.daysCount > allocated + 0.001) {
        throw new AppError(
          `Insufficient leave balance (remaining including pending: ${Math.max(0, roundMoney(allocated - used))} days)`,
          400,
          'INSUFFICIENT_LEAVE_BALANCE',
        );
      }
    }

    const id = uuidv4();
    db.prepare(`
      INSERT INTO leave_requests (id, organization_id, employee_id, leave_type_id, start_date, end_date, days_count, reason, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')
    `).run(id, req.tenantId, empId, data.leaveTypeId, data.startDate, data.endDate, data.daysCount, data.reason.trim());

    res.status(201).json({ item: db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id) });
  }),
);

hrRouter.patch(
  '/leaves/:id/decision',
  requirePermission('leaves.approve'),
  asyncHandler((req, res) => {
    const schema = z.object({
      decision: z.enum(['approved', 'rejected']),
      reviewNotes: z.string().optional(),
    });
    const data = schema.parse(req.body);

    const updated = withTransaction((db) => {
      const lr = db
        .prepare(
          `SELECT lr.*, lt.annual_quota, lt.is_paid
           FROM leave_requests lr
           JOIN leave_types lt ON lt.id = lr.leave_type_id
           WHERE lr.id = ? AND lr.organization_id = ?`,
        )
        .get(req.params.id, req.tenantId) as
        | {
            id: string;
            employee_id: string;
            leave_type_id: string;
            start_date: string;
            end_date: string;
            days_count: number;
            status: string;
            annual_quota: number;
            is_paid: number;
          }
        | undefined;
      if (!lr) throw new NotFoundError('Leave request not found');
      if (lr.status !== 'pending') {
        throw new AppError(`Leave request already ${lr.status}`, 400, 'INVALID_STATE');
      }

      if (data.decision === 'approved') {
        const overlappingApproved = db
          .prepare(
            `SELECT id, start_date, end_date FROM leave_requests
             WHERE organization_id = ? AND employee_id = ? AND id != ?
               AND status = 'approved' AND start_date <= ? AND end_date >= ?`,
          )
          .get(req.tenantId, lr.employee_id, lr.id, lr.end_date, lr.start_date) as
          | { id: string; start_date: string; end_date: string }
          | undefined;
        if (overlappingApproved) {
          throw new AppError(
            `Employee already has an approved leave overlapping ${overlappingApproved.start_date} to ${overlappingApproved.end_date}`,
            409,
            'OVERLAPPING_LEAVE',
          );
        }

        const year = Number.parseInt(lr.start_date.slice(0, 4), 10) || new Date().getFullYear();
        if (lr.is_paid === 1) {
          const bal = db
            .prepare(
              `SELECT allocated_days, used_days FROM leave_balances
               WHERE organization_id = ? AND employee_id = ? AND leave_type_id = ? AND year = ?`,
            )
            .get(req.tenantId, lr.employee_id, lr.leave_type_id, year) as
            | { allocated_days: number; used_days: number }
            | undefined;
          const allocated = bal?.allocated_days ?? lr.annual_quota;
          const used = bal?.used_days ?? 0;
          if (used + lr.days_count > allocated + 0.001) {
            throw new AppError(
              `Insufficient leave balance to approve (remaining: ${Math.max(0, roundMoney(allocated - used))} days)`,
              400,
              'INSUFFICIENT_LEAVE_BALANCE',
            );
          }
        }
      }

      db.prepare(`
        UPDATE leave_requests SET
          status = ?, reviewed_by = ?, reviewed_at = datetime('now'), review_notes = ?
        WHERE id = ?
      `).run(data.decision, req.user!.id, data.reviewNotes || null, lr.id);

      if (data.decision === 'approved') {
        const year = Number.parseInt(lr.start_date.slice(0, 4), 10) || new Date().getFullYear();
        db.prepare(`
          INSERT INTO leave_balances (id, organization_id, employee_id, leave_type_id, year, allocated_days, used_days)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (employee_id, leave_type_id, year)
          DO UPDATE SET used_days = used_days + excluded.used_days
        `).run(uuidv4(), req.tenantId, lr.employee_id, lr.leave_type_id, year, lr.annual_quota, lr.days_count);

        const attStmt = db.prepare(`
          INSERT INTO employee_attendance (id, organization_id, employee_id, attendance_date, status, remarks, marked_by)
          VALUES (?, ?, ?, ?, 'on_leave', 'Approved Leave', ?)
          ON CONFLICT (organization_id, employee_id, attendance_date)
          DO UPDATE SET status = 'on_leave', remarks = 'Approved Leave'
        `);
        for (const day of enumerateDates(lr.start_date, lr.end_date)) {
          attStmt.run(uuidv4(), req.tenantId, lr.employee_id, day, req.user!.id);
        }
      }

      return db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(lr.id);
    });

    res.json({ item: updated });
  }),
);

hrRouter.patch(
  '/leaves/:id/cancel',
  requirePermission('leaves.apply', 'leaves.approve'),
  asyncHandler((req, res) => {
    const db = getDb();
    const lr = db
      .prepare(
        `SELECT lr.id, lr.status, e.user_id
         FROM leave_requests lr
         JOIN employees e ON e.id = lr.employee_id
         WHERE lr.id = ? AND lr.organization_id = ?`,
      )
      .get(req.params.id, req.tenantId) as { id: string; status: string; user_id: string | null } | undefined;
    if (!lr) throw new NotFoundError('Leave request not found');
    if (!userHasPermission(req.user!, 'leaves.approve') && lr.user_id !== req.user!.id) {
      throw new ForbiddenError('You can only cancel your own pending leave requests');
    }
    if (lr.status !== 'pending') {
      throw new AppError(`Only pending leave requests can be cancelled (current: ${lr.status})`, 400, 'INVALID_STATE');
    }
    db.prepare("UPDATE leave_requests SET status = 'cancelled' WHERE id = ?").run(lr.id);
    res.json({ item: db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(lr.id) });
  }),
);

// Salary Structure
hrRouter.get(
  '/salary-structures',
  requirePermission('payroll.view', 'payroll.salary.manage', 'payroll.run'),
  asyncHandler((req, res) => {
    const items = getDb()
      .prepare(
        `SELECT e.id AS employee_id, e.employee_code, e.first_name || ' ' || e.last_name AS employee_name,
                e.department, e.designation, e.employee_type, e.employment_status,
                ss.id AS salary_structure_id,
                COALESCE(ss.basic_salary, 0) AS basic_salary,
                COALESCE(ss.hra, 0) AS hra,
                COALESCE(ss.allowances, 0) AS allowances,
                COALESCE(ss.pf_deduction, 0) AS pf_deduction,
                COALESCE(ss.tax_deduction, 0) AS tax_deduction,
                COALESCE(ss.other_deductions, 0) AS other_deductions,
                ss.effective_from,
                CASE WHEN ss.id IS NULL THEN 0 ELSE 1 END AS is_configured
         FROM employees e
         LEFT JOIN salary_structures ss ON ss.employee_id = e.id AND ss.organization_id = e.organization_id
         WHERE e.organization_id = ? AND e.employment_status IN ('active', 'on_leave')
         ORDER BY e.department ASC, e.first_name ASC`,
      )
      .all(req.tenantId);
    res.json({ items });
  }),
);
hrRouter.put(
  '/salary-structures/:employeeId',
  requirePermission('payroll.salary.manage'),
  asyncHandler((req, res) => {
    const schema = z.object({
      basicSalary: z.number().nonnegative(),
      hra: z.number().nonnegative(),
      allowances: z.number().nonnegative(),
      pfDeduction: z.number().nonnegative(),
      taxDeduction: z.number().nonnegative(),
      otherDeductions: z.number().nonnegative().optional(),
      effectiveFrom: z.string().min(8),
    });
    const data = schema.parse(req.body);
    const db = getDb();
    const emp = db
      .prepare('SELECT id FROM employees WHERE id = ? AND organization_id = ?')
      .get(req.params.employeeId, req.tenantId);
    if (!emp) throw new NotFoundError('Employee not found');

    db.prepare(`
      INSERT INTO salary_structures (
        id, organization_id, employee_id, basic_salary, hra, allowances,
        pf_deduction, tax_deduction, other_deductions, effective_from, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT (employee_id)
      DO UPDATE SET
        basic_salary = excluded.basic_salary,
        hra = excluded.hra,
        allowances = excluded.allowances,
        pf_deduction = excluded.pf_deduction,
        tax_deduction = excluded.tax_deduction,
        other_deductions = excluded.other_deductions,
        effective_from = excluded.effective_from,
        updated_at = datetime('now')
    `).run(
      uuidv4(),
      req.tenantId,
      req.params.employeeId,
      data.basicSalary,
      data.hra,
      data.allowances,
      data.pfDeduction,
      data.taxDeduction,
      data.otherDeductions ?? 0,
      data.effectiveFrom,
    );

    res.json({ item: db.prepare('SELECT * FROM salary_structures WHERE employee_id = ?').get(req.params.employeeId) });
  }),
);

// Payroll Runs & Payslips
hrRouter.get(
  '/payroll/runs',
  requirePermission('payroll.view', 'payroll.run'),
  asyncHandler((req, res) => {
    const db = getDb();
    const runs = db
      .prepare('SELECT * FROM payroll_runs WHERE organization_id = ? ORDER BY year DESC, month DESC')
      .all(req.tenantId) as Array<Record<string, unknown>>;

    const itemsStmt = db.prepare(`
      SELECT pi.*, e.first_name || ' ' || e.last_name AS employee_name, e.employee_code, e.department, e.designation
      FROM payroll_items pi
      JOIN employees e ON e.id = pi.employee_id
      WHERE pi.payroll_run_id = ?
      ORDER BY e.employee_code ASC
    `);
    for (const r of runs) {
      r.items = itemsStmt.all(r.id);
    }
    res.json({ items: runs });
  }),
);

hrRouter.post(
  '/payroll/runs',
  requirePermission('payroll.run'),
  asyncHandler((req, res) => {
    const schema = z.object({
      month: z.number().int().min(1).max(12),
      year: z.number().int().min(2020).max(2100),
      workingDays: z.number().int().min(1).max(31).optional(),
    });
    const data = schema.parse(req.body);
    const workingDays = data.workingDays ?? 26;
    const monthPrefix = `${data.year}-${String(data.month).padStart(2, '0')}-%`;

    const createdRun = withTransaction((db) => {
      const existing = db
        .prepare('SELECT id FROM payroll_runs WHERE organization_id = ? AND month = ? AND year = ?')
        .get(req.tenantId, data.month, data.year);
      if (existing) {
        throw new ConflictError(`Payroll for ${data.month}/${data.year} has already been generated`);
      }

      const employees = db
        .prepare(
          `SELECT e.id, ss.basic_salary, ss.hra, ss.allowances, ss.pf_deduction, ss.tax_deduction, ss.other_deductions
           FROM employees e
           JOIN salary_structures ss ON ss.employee_id = e.id
           WHERE e.organization_id = ? AND e.employment_status IN ('active', 'on_leave')`,
        )
        .all(req.tenantId) as Array<{
        id: string;
        basic_salary: number;
        hra: number;
        allowances: number;
        pf_deduction: number;
        tax_deduction: number;
        other_deductions: number;
      }>;

      if (employees.length === 0) {
        throw new AppError('No active employees with configured salary structures', 400, 'NO_SALARIES');
      }

      const runId = uuidv4();
      let totalGross = 0;
      let totalDeductions = 0;
      let totalNet = 0;

      db.prepare(`
        INSERT INTO payroll_runs (id, organization_id, month, year, status, generated_by)
        VALUES (?, ?, ?, ?, 'finalized', ?)
      `).run(runId, req.tenantId, data.month, data.year, req.user!.id);

      const attStmt = db.prepare(`
        SELECT attendance_date, status
        FROM employee_attendance
        WHERE organization_id = ? AND employee_id = ? AND attendance_date LIKE ?
      `);

      const monthStart = `${data.year}-${String(data.month).padStart(2, '0')}-01`;
      const lastDay = new Date(Date.UTC(data.year, data.month, 0)).getUTCDate();
      const monthEnd = `${data.year}-${String(data.month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

      const unpaidLeaveStmt = db.prepare(`
        SELECT lr.start_date, lr.end_date, lr.days_count
        FROM leave_requests lr
        JOIN leave_types lt ON lt.id = lr.leave_type_id
        WHERE lr.organization_id = ? AND lr.employee_id = ?
          AND lr.status = 'approved' AND lt.is_paid = 0
          AND lr.start_date <= ? AND lr.end_date >= ?
      `);

      const insertItem = db.prepare(`
        INSERT INTO payroll_items (
          id, organization_id, payroll_run_id, employee_id, working_days, present_days,
          paid_leave_days, lop_days, basic_salary, hra, allowances, gross_pay,
          statutory_deductions, lop_deduction, net_pay, payment_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
      `);

      for (const emp of employees) {
        const attRows = attStmt.all(req.tenantId, emp.id, monthPrefix) as Array<{
          attendance_date: string;
          status: string;
        }>;
        const absentDates = new Set<string>();
        let absentDays = 0;
        let halfDays = 0;
        let onLeaveDays = 0;
        let presentMarked = 0;

        for (const r of attRows) {
          if (r.status === 'absent') {
            absentDays += 1;
            absentDates.add(r.attendance_date);
          } else if (r.status === 'half_day') {
            halfDays += 1;
            presentMarked += 0.5;
          } else if (r.status === 'on_leave') {
            onLeaveDays += 1;
          } else if (r.status === 'present' || r.status === 'late') {
            presentMarked += 1;
          }
        }

        const unpaidLeaves = unpaidLeaveStmt.all(req.tenantId, emp.id, monthEnd, monthStart) as Array<{
          start_date: string;
          end_date: string;
          days_count: number;
        }>;
        let unpaidLeaveDays = 0;
        for (const ul of unpaidLeaves) {
          const overlapStart = ul.start_date > monthStart ? ul.start_date : monthStart;
          const overlapEnd = ul.end_date < monthEnd ? ul.end_date : monthEnd;
          const overlapDates = enumerateDates(overlapStart, overlapEnd);
          // Exclude dates already marked 'absent' in attendance so LOP is not double-counted.
          const nonAbsentOverlap = overlapDates.filter((d) => !absentDates.has(d)).length;
          unpaidLeaveDays +=
            ul.start_date >= monthStart && ul.end_date <= monthEnd && absentDates.size === 0
              ? ul.days_count
              : nonAbsentOverlap;
        }
        const paidLeaveDays = Math.max(0, onLeaveDays - unpaidLeaveDays);
        const lopDays = roundMoney(absentDays + halfDays * 0.5 + unpaidLeaveDays);
        const presentDays =
          presentMarked > 0 ? roundMoney(presentMarked) : Math.max(0, roundMoney(workingDays - lopDays - paidLeaveDays));

        const gross = roundMoney(emp.basic_salary + emp.hra + emp.allowances);
        const statutory = roundMoney(emp.pf_deduction + emp.tax_deduction + emp.other_deductions);
        const lopDeduction = roundMoney((gross / workingDays) * lopDays);
        const net = roundMoney(Math.max(0, gross - statutory - lopDeduction));

        totalGross = roundMoney(totalGross + gross);
        totalDeductions = roundMoney(totalDeductions + statutory + lopDeduction);
        totalNet = roundMoney(totalNet + net);

        insertItem.run(
          uuidv4(),
          req.tenantId,
          runId,
          emp.id,
          workingDays,
          presentDays,
          paidLeaveDays,
          lopDays,
          emp.basic_salary,
          emp.hra,
          emp.allowances,
          gross,
          statutory,
          lopDeduction,
          net,
        );
      }

      db.prepare('UPDATE payroll_runs SET total_gross = ?, total_deductions = ?, total_net = ? WHERE id = ?').run(
        totalGross,
        totalDeductions,
        totalNet,
        runId,
      );

      const run = db.prepare('SELECT * FROM payroll_runs WHERE id = ?').get(runId) as Record<string, unknown>;
      run.items = db.prepare('SELECT * FROM payroll_items WHERE payroll_run_id = ?').all(runId);
      return run;
    });

    res.status(201).json({ item: createdRun });
  }),
);

hrRouter.post(
  '/payroll/runs/:id/mark-paid',
  requirePermission('payroll.run'),
  asyncHandler((req, res) => {
    const schema = z.object({ paymentRef: z.string().optional() });
    const data = schema.parse(req.body || {});
    withTransaction((db) => {
      const run = db
        .prepare('SELECT id, status FROM payroll_runs WHERE id = ? AND organization_id = ?')
        .get(req.params.id, req.tenantId) as { id: string; status: string } | undefined;
      if (!run) throw new NotFoundError('Payroll run not found');
      if (run.status === 'paid') {
        throw new AppError('Payroll run has already been marked as paid', 400, 'ALREADY_PAID');
      }
      db.prepare("UPDATE payroll_runs SET status = 'paid', paid_at = datetime('now') WHERE id = ?").run(req.params.id);
      db.prepare("UPDATE payroll_items SET payment_status = 'paid', payment_ref = ?, paid_at = datetime('now') WHERE payroll_run_id = ?").run(
        data.paymentRef || `PAY-${Date.now()}`,
        req.params.id,
      );
    });
    res.json({ item: getDb().prepare('SELECT * FROM payroll_runs WHERE id = ?').get(req.params.id) });
  }),
);

hrRouter.delete(
  '/payroll/runs/:id',
  requirePermission('payroll.run'),
  asyncHandler((req, res) => {
    const db = getDb();
    const run = db
      .prepare('SELECT id, status FROM payroll_runs WHERE id = ? AND organization_id = ?')
      .get(req.params.id, req.tenantId) as { id: string; status: string } | undefined;
    if (!run) throw new NotFoundError('Payroll run not found');
    if (run.status === 'paid') {
      throw new AppError('Cannot delete a payroll run that is already marked as paid', 400, 'ALREADY_PAID');
    }
    db.prepare('DELETE FROM payroll_runs WHERE id = ? AND organization_id = ?').run(req.params.id, req.tenantId);
    res.json({ deleted: true });
  }),
);
