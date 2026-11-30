import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { isAdminRole, userHasPermission } from '../config/permissions.js';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import { requireTenant } from '../middleware/tenant.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { NotFoundError } from '../utils/errors.js';
import { buildPaginatedResponse, parsePagination } from '../utils/pagination.js';
import { assertOrgScoped, nextSequenceNo, unlinkSafe } from '../utils/validation.js';

export const employeesRouter = Router();
employeesRouter.use(requireAuth, requireTenant);

const EMPLOYEE_LIST_PERMS = [
  'employees.view',
  'employees.manage',
  'employees.documents.view',
  'employees.documents.manage',
  'employees.documents.verify',
  'attendance.employees.view',
  'attendance.employees.manage',
  'leaves.approve',
  'payroll.view',
  'payroll.salary.manage',
  'payroll.run',
  'academics.view',
  'academics.manage',
];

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
  requirePermission(...EMPLOYEE_LIST_PERMS),
  asyncHandler((req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : null;
    const department = typeof req.query.department === 'string' ? req.query.department : null;
    const employeeType = typeof req.query.employeeType === 'string' ? req.query.employeeType : null;
    const paging = parsePagination(req.query as Record<string, unknown>, 100, 500);

    const user = req.user!;
    const isAdmin = isAdminRole(user.role);
    const hasAny = (...perms: string[]) => isAdmin || perms.some((p) => userHasPermission(user, p));
    const canSeeProfile = hasAny('employees.view', 'employees.manage', 'leaves.approve');
    const canSeeSalary = hasAny('payroll.view', 'payroll.salary.manage', 'payroll.run');
    const canSeeBankTax = hasAny('employees.manage', 'payroll.view', 'payroll.salary.manage', 'payroll.run');
    const canSeeDocsCount = hasAny(
      'employees.view',
      'employees.manage',
      'employees.documents.view',
      'employees.documents.manage',
      'employees.documents.verify',
    );

    const params: unknown[] = [req.tenantId];
    let whereSql = 'WHERE e.organization_id = ?';
    if (department) {
      whereSql += ' AND e.department = ?';
      params.push(department);
    }
    if (employeeType) {
      whereSql += ' AND e.employee_type = ?';
      params.push(employeeType);
    }
    if (search) {
      whereSql += ' AND (e.first_name LIKE ? OR e.last_name LIKE ? OR e.employee_code LIKE ? OR e.department LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }

    const db = getDb();
    const total = (db.prepare(`SELECT COUNT(*) AS cnt FROM employees e ${whereSql}`).get(...params) as { cnt: number }).cnt;

    const sql =
      canSeeProfile || canSeeSalary
        ? `
        WITH paged AS (
          SELECT e.id, e.organization_id, e.branch_id, e.user_id, e.employee_code, e.first_name, e.last_name,
                 e.email, e.phone, e.dob, e.gender, e.department, e.designation, e.employee_type, e.employment_status,
                 e.joining_date, e.qualification, e.specialization, e.address, e.created_at
                 ${canSeeBankTax ? ', e.bank_name, e.account_number_masked, e.ifsc_or_routing, e.tax_id' : ''}
          FROM employees e
          ${whereSql}
          ORDER BY e.created_at DESC
          LIMIT ? OFFSET ?
        )
        SELECT p0.*, b.name AS branch_name
               ${canSeeSalary ? ', ss.basic_salary, ss.hra, ss.allowances' : ''}
               ${
                 canSeeDocsCount
                   ? `, (SELECT COUNT(*) FROM documents d
                        WHERE d.organization_id = p0.organization_id AND d.entity_type = 'employee' AND d.entity_id = p0.id AND d.verification_status = 'verified') AS verified_docs_count,
                      (SELECT COUNT(*) FROM documents d
                        WHERE d.organization_id = p0.organization_id AND d.entity_type = 'employee' AND d.entity_id = p0.id) AS total_docs_count`
                   : ''
               }
        FROM paged p0
        LEFT JOIN branches b ON b.id = p0.branch_id
        ${canSeeSalary ? 'LEFT JOIN salary_structures ss ON ss.employee_id = p0.id' : ''}
        ORDER BY p0.created_at DESC
      `
        : `
        SELECT e.id, e.organization_id, e.branch_id, e.employee_code, e.first_name, e.last_name,
               e.department, e.designation, e.employee_type, e.employment_status
        FROM employees e
        ${whereSql}
        ORDER BY e.created_at DESC
        LIMIT ? OFFSET ?
      `;

    const items = db.prepare(sql).all(...params, paging.limit, paging.offset);
    res.json(buildPaginatedResponse(items, total, paging));
  }),
);

employeesRouter.get(
  '/:id',
  requirePermission('employees.view', 'employees.manage', 'employees.documents.view', 'employees.documents.manage', 'employees.documents.verify'),
  asyncHandler((req, res) => {
    const db = getDb();
    const user = req.user!;
    const isAdmin = isAdminRole(user.role);
    const hasAny = (...perms: string[]) => isAdmin || perms.some((p) => userHasPermission(user, p));
    const canViewProfile = hasAny('employees.view', 'employees.manage');
    const canViewDocs = hasAny('employees.view', 'employees.manage', 'employees.documents.view', 'employees.documents.manage', 'employees.documents.verify');
    const canViewSalary = hasAny('payroll.view', 'payroll.salary.manage', 'payroll.run');
    const canViewBankTax = hasAny('employees.manage', 'payroll.view', 'payroll.salary.manage', 'payroll.run');
    const canViewAttendance = hasAny('attendance.employees.view', 'attendance.employees.manage');
    const canViewLeaves = hasAny('leaves.view', 'leaves.approve');

    const empRow = db
      .prepare(
        `SELECT e.*, b.name AS branch_name
         FROM employees e
         LEFT JOIN branches b ON b.id = e.branch_id
         WHERE e.id = ? AND e.organization_id = ?`,
      )
      .get(req.params.id, req.tenantId) as Record<string, unknown> | undefined;

    if (!empRow) throw new NotFoundError('Employee not found');

    const employee = canViewProfile
      ? (() => {
          const copy = { ...empRow };
          if (!canViewBankTax) {
            delete copy.bank_name;
            delete copy.account_number_masked;
            delete copy.ifsc_or_routing;
            delete copy.tax_id;
          }
          return copy;
        })()
      : {
          id: empRow.id,
          organization_id: empRow.organization_id,
          branch_id: empRow.branch_id,
          branch_name: empRow.branch_name,
          employee_code: empRow.employee_code,
          first_name: empRow.first_name,
          last_name: empRow.last_name,
          department: empRow.department,
          designation: empRow.designation,
          employee_type: empRow.employee_type,
          employment_status: empRow.employment_status,
        };

    const documents = canViewDocs
      ? db
          .prepare("SELECT * FROM documents WHERE entity_type = 'employee' AND entity_id = ? AND organization_id = ? ORDER BY created_at DESC")
          .all(req.params.id, req.tenantId)
      : [];

    const salaryStructure = canViewSalary
      ? db
          .prepare('SELECT * FROM salary_structures WHERE employee_id = ? AND organization_id = ?')
          .get(req.params.id, req.tenantId)
      : null;

    const attendance = canViewAttendance
      ? db
          .prepare('SELECT * FROM employee_attendance WHERE employee_id = ? AND organization_id = ? ORDER BY attendance_date DESC LIMIT 30')
          .all(req.params.id, req.tenantId)
      : [];

    const leaves = canViewLeaves
      ? db
          .prepare(
            `SELECT lr.*, lt.name AS leave_type_name
             FROM leave_requests lr
             JOIN leave_types lt ON lt.id = lr.leave_type_id
             WHERE lr.employee_id = ? AND lr.organization_id = ?
             ORDER BY lr.created_at DESC`,
          )
          .all(req.params.id, req.tenantId)
      : [];

    const payslips = canViewSalary
      ? db
          .prepare(
            `SELECT pi.*, pr.month, pr.year, pr.status AS run_status
             FROM payroll_items pi
             JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
             WHERE pi.employee_id = ? AND pi.organization_id = ?
             ORDER BY pr.year DESC, pr.month DESC`,
          )
          .all(req.params.id, req.tenantId)
      : [];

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
      assertOrgScoped(db, 'branches', data.branchId, req.tenantId!, 'Branch');
      assertOrgScoped(db, 'users', data.userId, req.tenantId!, 'User');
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
    const existing = db
      .prepare(
        `SELECT id, joining_date, email, dob, gender, qualification, specialization, address,
                bank_name, account_number_masked, ifsc_or_routing, tax_id
         FROM employees WHERE id = ? AND organization_id = ?`,
      )
      .get(req.params.id, req.tenantId) as
      | {
          id: string;
          joining_date: string;
          email: string | null;
          dob: string | null;
          gender: string | null;
          qualification: string | null;
          specialization: string | null;
          address: string | null;
          bank_name: string | null;
          account_number_masked: string | null;
          ifsc_or_routing: string | null;
          tax_id: string | null;
        }
      | undefined;
    if (!existing) throw new NotFoundError('Employee not found');

    assertOrgScoped(db, 'branches', data.branchId, req.tenantId!, 'Branch');
    assertOrgScoped(db, 'users', data.userId, req.tenantId!, 'User');

    const nextNullable = (val: string | undefined, prev: string | null) =>
      val === undefined ? prev : val.trim() || null;

    withTransaction((tx) => {
      tx.prepare(`
        UPDATE employees SET
          branch_id = COALESCE(?, branch_id),
          employee_code = COALESCE(?, employee_code),
          first_name = COALESCE(?, first_name),
          last_name = COALESCE(?, last_name),
          email = ?,
          phone = COALESCE(?, phone),
          dob = ?,
          gender = ?,
          department = COALESCE(?, department),
          designation = COALESCE(?, designation),
          employee_type = COALESCE(?, employee_type),
          employment_status = COALESCE(?, employment_status),
          joining_date = COALESCE(?, joining_date),
          qualification = ?,
          specialization = ?,
          address = ?,
          bank_name = ?,
          account_number_masked = ?,
          ifsc_or_routing = ?,
          tax_id = ?
        WHERE id = ? AND organization_id = ?
      `).run(
        data.branchId ?? null,
        data.employeeCode?.trim() || null,
        data.firstName?.trim() || null,
        data.lastName?.trim() || null,
        nextNullable(data.email, existing.email),
        data.phone?.trim() || null,
        nextNullable(data.dob, existing.dob),
        nextNullable(data.gender, existing.gender),
        data.department?.trim() || null,
        data.designation?.trim() || null,
        data.employeeType ?? null,
        data.employmentStatus ?? null,
        data.joiningDate ?? null,
        nextNullable(data.qualification, existing.qualification),
        nextNullable(data.specialization, existing.specialization),
        nextNullable(data.address, existing.address),
        nextNullable(data.bankName, existing.bank_name),
        nextNullable(data.accountNumberMasked, existing.account_number_masked),
        nextNullable(data.ifscOrRouting, existing.ifsc_or_routing),
        nextNullable(data.taxId, existing.tax_id),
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
    let docPaths: string[] = [];
    const deleted = withTransaction((db) => {
      docPaths = (
        db
          .prepare("SELECT stored_path FROM documents WHERE entity_type = 'employee' AND entity_id = ? AND organization_id = ?")
          .all(req.params.id, req.tenantId) as Array<{ stored_path: string }>
      ).map((d) => d.stored_path);

      db.prepare("DELETE FROM documents WHERE entity_type = 'employee' AND entity_id = ? AND organization_id = ?").run(
        req.params.id,
        req.tenantId,
      );
      const info = db.prepare('DELETE FROM employees WHERE id = ? AND organization_id = ?').run(req.params.id, req.tenantId);
      return info.changes;
    });
    if (deleted === 0) throw new NotFoundError('Employee not found');
    for (const p of docPaths) {
      unlinkSafe(p);
    }
    res.json({ deleted: true });
  }),
);
