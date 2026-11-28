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

export const employeesRouter = Router();
employeesRouter.use(requireAuth, requireTenant);

const employeeSchema = z.object({
  branchId: z.string().optional(),
  userId: z.string().optional(),
  employeeCode: z.string().optional(),
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().min(6),
  dob: z.string().optional(),
  gender: z.string().optional(),
  department: z.string().min(2),
  designation: z.string().min(2),
  employeeType: z.enum(['teaching', 'non_teaching']),
  employmentStatus: z.enum(['active', 'on_leave', 'resigned', 'terminated']).optional(),
  joiningDate: z.string().min(8),
  qualification: z.string().optional(),
  specialization: z.string().optional(),
  address: z.string().optional(),
  bankName: z.string().optional(),
  accountNumberMasked: z.string().optional(),
  ifscOrRouting: z.string().optional(),
  taxId: z.string().optional(),
  basicSalary: z.number().nonnegative().optional(),
  hra: z.number().nonnegative().optional(),
  allowances: z.number().nonnegative().optional(),
});

employeesRouter.get(
  '/',
  asyncHandler((req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : null;
    const department = typeof req.query.department === 'string' ? req.query.department : null;
    const employeeType = typeof req.query.employeeType === 'string' ? req.query.employeeType : null;

    const params: unknown[] = [req.tenantId];
    let sql = `
      SELECT e.*, b.name AS branch_name,
             ss.basic_salary, ss.hra, ss.allowances,
             (SELECT COUNT(*) FROM documents d WHERE d.entity_type = 'employee' AND d.entity_id = e.id AND d.verification_status = 'verified') AS verified_docs_count,
             (SELECT COUNT(*) FROM documents d WHERE d.entity_type = 'employee' AND d.entity_id = e.id) AS total_docs_count
      FROM employees e
      LEFT JOIN branches b ON b.id = e.branch_id
      LEFT JOIN salary_structures ss ON ss.employee_id = e.id
      WHERE e.organization_id = ?
    `;
    if (department) {
      sql += ' AND e.department = ?';
      params.push(department);
    }
    if (employeeType) {
      sql += ' AND e.employee_type = ?';
      params.push(employeeType);
    }
    if (search) {
      sql += ' AND (e.first_name LIKE ? OR e.last_name LIKE ? OR e.employee_code LIKE ? OR e.department LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    sql += ' ORDER BY e.created_at DESC';
    res.json({ items: getDb().prepare(sql).all(...params) });
  }),
);

employeesRouter.get(
  '/:id',
  asyncHandler((req, res) => {
    const db = getDb();
    const employee = db
      .prepare(
        `SELECT e.*, b.name AS branch_name
         FROM employees e
         LEFT JOIN branches b ON b.id = e.branch_id
         WHERE e.id = ? AND e.organization_id = ?`,
      )
      .get(req.params.id, req.tenantId);

    if (!employee) throw new NotFoundError('Employee not found');

    const documents = db
      .prepare("SELECT * FROM documents WHERE entity_type = 'employee' AND entity_id = ? AND organization_id = ? ORDER BY created_at DESC")
      .all(req.params.id, req.tenantId);

    const salaryStructure = db
      .prepare('SELECT * FROM salary_structures WHERE employee_id = ? AND organization_id = ?')
      .get(req.params.id, req.tenantId);

    const attendance = db
      .prepare('SELECT * FROM employee_attendance WHERE employee_id = ? AND organization_id = ? ORDER BY attendance_date DESC LIMIT 30')
      .all(req.params.id, req.tenantId);

    const leaves = db
      .prepare(
        `SELECT lr.*, lt.name AS leave_type_name
         FROM leave_requests lr
         JOIN leave_types lt ON lt.id = lr.leave_type_id
         WHERE lr.employee_id = ? AND lr.organization_id = ?
         ORDER BY lr.created_at DESC`,
      )
      .all(req.params.id, req.tenantId);

    const payslips = db
      .prepare(
        `SELECT pi.*, pr.month, pr.year, pr.status AS run_status
         FROM payroll_items pi
         JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
         WHERE pi.employee_id = ? AND pi.organization_id = ?
         ORDER BY pr.year DESC, pr.month DESC`,
      )
      .all(req.params.id, req.tenantId);

    res.json({ employee, documents, salaryStructure, attendance, leaves, payslips });
  }),
);

employeesRouter.post(
  '/',
  requirePermission('employees.manage'),
  asyncHandler((req, res) => {
    const data = employeeSchema.parse(req.body);
    const id = uuidv4();

    withTransaction((db) => {
      const code = data.employeeCode?.trim() || nextSequenceNo(db, 'employees', 'employee_code', req.tenantId!, 'EMP');
      db.prepare(`
        INSERT INTO employees (
          id, organization_id, branch_id, user_id, employee_code, first_name, last_name,
          email, phone, dob, gender, department, designation, employee_type, employment_status,
          joining_date, qualification, specialization, address, bank_name, account_number_masked,
          ifsc_or_routing, tax_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        req.tenantId,
        data.branchId || null,
        data.userId || null,
        code,
        data.firstName.trim(),
        data.lastName.trim(),
        data.email || null,
        data.phone.trim(),
        data.dob || null,
        data.gender || null,
        data.department.trim(),
        data.designation.trim(),
        data.employeeType,
        data.employmentStatus || 'active',
        data.joiningDate,
        data.qualification || null,
        data.specialization || null,
        data.address || null,
        data.bankName || null,
        data.accountNumberMasked || null,
        data.ifscOrRouting || null,
        data.taxId || null,
      );

      if (data.basicSalary !== undefined) {
        db.prepare(`
          INSERT INTO salary_structures (id, organization_id, employee_id, basic_salary, hra, allowances, pf_deduction, tax_deduction, other_deductions, effective_from)
          VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?)
        `).run(uuidv4(), req.tenantId, id, data.basicSalary, data.hra ?? 0, data.allowances ?? 0, data.joiningDate);
      }
    });

    res.status(201).json({ item: getDb().prepare('SELECT * FROM employees WHERE id = ?').get(id) });
  }),
);

employeesRouter.patch(
  '/:id',
  requirePermission('employees.manage'),
  asyncHandler((req, res) => {
    const data = employeeSchema.partial().parse(req.body);
    const db = getDb();
    const existing = db.prepare('SELECT id, joining_date FROM employees WHERE id = ? AND organization_id = ?').get(req.params.id, req.tenantId) as
      | { id: string; joining_date: string }
      | undefined;
    if (!existing) throw new NotFoundError('Employee not found');

    withTransaction((tx) => {
      tx.prepare(`
        UPDATE employees SET
          branch_id = COALESCE(?, branch_id),
          employee_code = COALESCE(?, employee_code),
          first_name = COALESCE(?, first_name),
          last_name = COALESCE(?, last_name),
          email = COALESCE(?, email),
          phone = COALESCE(?, phone),
          dob = COALESCE(?, dob),
          gender = COALESCE(?, gender),
          department = COALESCE(?, department),
          designation = COALESCE(?, designation),
          employee_type = COALESCE(?, employee_type),
          employment_status = COALESCE(?, employment_status),
          joining_date = COALESCE(?, joining_date),
          qualification = COALESCE(?, qualification),
          specialization = COALESCE(?, specialization),
          address = COALESCE(?, address),
          bank_name = COALESCE(?, bank_name),
          account_number_masked = COALESCE(?, account_number_masked),
          ifsc_or_routing = COALESCE(?, ifsc_or_routing),
          tax_id = COALESCE(?, tax_id)
        WHERE id = ? AND organization_id = ?
      `).run(
        data.branchId ?? null,
        data.employeeCode?.trim() || null,
        data.firstName ?? null,
        data.lastName ?? null,
        data.email === '' ? null : (data.email ?? null),
        data.phone ?? null,
        data.dob ?? null,
        data.gender ?? null,
        data.department ?? null,
        data.designation ?? null,
        data.employeeType ?? null,
        data.employmentStatus ?? null,
        data.joiningDate ?? null,
        data.qualification ?? null,
        data.specialization ?? null,
        data.address ?? null,
        data.bankName ?? null,
        data.accountNumberMasked ?? null,
        data.ifscOrRouting ?? null,
        data.taxId ?? null,
        req.params.id,
        req.tenantId,
      );

      if (data.basicSalary !== undefined || data.hra !== undefined || data.allowances !== undefined) {
        const sal = tx
          .prepare('SELECT id, basic_salary, hra, allowances FROM salary_structures WHERE employee_id = ? AND organization_id = ?')
          .get(req.params.id, req.tenantId) as
          | { id: string; basic_salary: number; hra: number; allowances: number }
          | undefined;
        if (sal) {
          tx.prepare('UPDATE salary_structures SET basic_salary = ?, hra = ?, allowances = ? WHERE id = ?').run(
            data.basicSalary ?? sal.basic_salary,
            data.hra ?? sal.hra,
            data.allowances ?? sal.allowances,
            sal.id,
          );
        } else {
          tx.prepare(`
            INSERT INTO salary_structures (id, organization_id, employee_id, basic_salary, hra, allowances, pf_deduction, tax_deduction, other_deductions, effective_from)
            VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?)
          `).run(
            uuidv4(),
            req.tenantId,
            req.params.id,
            data.basicSalary ?? 0,
            data.hra ?? 0,
            data.allowances ?? 0,
            data.joiningDate || existing.joining_date,
          );
        }
      }
    });
    res.json({ item: db.prepare('SELECT * FROM employees WHERE id = ?').get(req.params.id) });
  }),
);

employeesRouter.delete(
  '/:id',
  requirePermission('employees.manage'),
  asyncHandler((req, res) => {
    const deleted = withTransaction((db) => {
      db.prepare("DELETE FROM documents WHERE entity_type = 'employee' AND entity_id = ? AND organization_id = ?").run(
        req.params.id,
        req.tenantId,
      );
      const info = db.prepare('DELETE FROM employees WHERE id = ? AND organization_id = ?').run(req.params.id, req.tenantId);
      return info.changes;
    });
    if (deleted === 0) throw new NotFoundError('Employee not found');
    res.json({ deleted: true });
  }),
);
