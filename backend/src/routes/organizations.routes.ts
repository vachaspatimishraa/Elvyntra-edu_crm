import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import {
  ALL_MODULE_IDS,
  ALL_PERMISSION_IDS,
  EDU_MODULES,
  EDU_PERMISSIONS,
  ROLE_PRESETS,
  resolveEffectiveAccess,
  sanitizeModulesAndPermissions,
} from '../config/permissions.js';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission, requireRoles } from '../middleware/rbac.js';
import type { UserRole } from '../types/express.js';
import { requireTenant } from '../middleware/tenant.js';
import { uploadLogoMiddleware } from '../middleware/upload.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { formatDualBranding, type OrganizationRow } from '../utils/branding.js';
import { AppError, ForbiddenError, NotFoundError } from '../utils/errors.js';

export const organizationsRouter = Router();
organizationsRouter.use(requireAuth);

const createOrgSchema = z.object({
  name: z.string().min(2),
  code: z.string().min(2).max(20),
  crmTitle: z.string().min(2),
  shortName: z.string().optional(),
  institutionType: z.enum(['school', 'college', 'both']),
  affiliationBoard: z.string().optional(),
  customDomain: z.string().optional(),
  primaryColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  accentColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  receiptFooter: z.string().optional(),
  showVendorBranding: z.boolean().optional(),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().optional(),
  address: z.string().optional(),
  website: z.string().optional(),
  adminName: z.string().min(2).optional(),
  adminEmail: z.string().email().optional(),
  adminPassword: z.string().min(6).optional(),
});

organizationsRouter.get(
  '/',
  requireRoles('super_admin'),
  asyncHandler((_req, res) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM organizations ORDER BY created_at DESC').all() as OrganizationRow[];
    res.json({ items: rows.map((r) => formatDualBranding(r).tenant) });
  }),
);

organizationsRouter.post(
  '/',
  requireRoles('super_admin'),
  asyncHandler((req, res) => {
    const data = createOrgSchema.parse(req.body);
    const orgId = uuidv4();
    const branchId = uuidv4();
    const sessionId = uuidv4();

    withTransaction((db) => {
      db.prepare(`
        INSERT INTO organizations (
          id, name, code, crm_title, short_name, institution_type, affiliation_board,
          custom_domain, primary_color, accent_color, receipt_footer, show_vendor_branding,
          email, phone, address, website, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')
      `).run(
        orgId,
        data.name.trim(),
        data.code.trim().toUpperCase(),
        data.crmTitle.trim(),
        data.shortName?.trim() || data.code.trim().toUpperCase(),
        data.institutionType,
        data.affiliationBoard || null,
        data.customDomain?.trim() || null,
        data.primaryColor || '#1E40AF',
        data.accentColor || '#0EA5E9',
        data.receiptFooter || null,
        data.showVendorBranding === false ? 0 : 1,
        data.email || null,
        data.phone || null,
        data.address || null,
        data.website || null,
      );

      db.prepare(`
        INSERT INTO branches (id, organization_id, name, code, is_main, address, phone, email)
        VALUES (?, ?, 'Main Campus', ?, 1, ?, ?, ?)
      `).run(branchId, orgId, `${data.code.trim().toUpperCase()}-MAIN`, data.address || null, data.phone || null, data.email || null);

      const year = new Date().getFullYear();
      db.prepare(`
        INSERT INTO academic_sessions (id, organization_id, name, start_date, end_date, is_active)
        VALUES (?, ?, ?, ?, ?, 1)
      `).run(sessionId, orgId, `${year}-${year + 1}`, `${year}-04-01`, `${year + 1}-03-31`);

      if (data.adminEmail && data.adminPassword) {
        db.prepare(`
          INSERT INTO users (id, organization_id, branch_id, email, password_hash, full_name, role)
          VALUES (?, ?, ?, ?, ?, ?, 'org_admin')
        `).run(
          uuidv4(),
          orgId,
          branchId,
          data.adminEmail.trim().toLowerCase(),
          bcrypt.hashSync(data.adminPassword, 10),
          data.adminName || `${data.code.toUpperCase()} Admin`,
        );
      }
    });

    const created = getDb().prepare('SELECT * FROM organizations WHERE id = ?').get(orgId) as OrganizationRow;
    res.status(201).json({ item: formatDualBranding(created).tenant });
  }),
);

organizationsRouter.patch(
  '/:id',
  requireRoles('super_admin'),
  asyncHandler((req, res) => {
    const targetId = req.params.id;
    if (req.user!.role !== 'super_admin' && req.user!.organizationId !== targetId) {
      throw new ForbiddenError('Cannot update another organization');
    }

    const patchSchema = createOrgSchema.partial();
    const data = patchSchema.parse(req.body);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM organizations WHERE id = ?').get(targetId) as OrganizationRow | undefined;
    if (!existing) throw new NotFoundError('Organization not found');

    db.prepare(`
      UPDATE organizations SET
        name = COALESCE(?, name),
        crm_title = COALESCE(?, crm_title),
        short_name = COALESCE(?, short_name),
        institution_type = COALESCE(?, institution_type),
        affiliation_board = COALESCE(?, affiliation_board),
        custom_domain = COALESCE(?, custom_domain),
        primary_color = COALESCE(?, primary_color),
        accent_color = COALESCE(?, accent_color),
        receipt_footer = COALESCE(?, receipt_footer),
        show_vendor_branding = COALESCE(?, show_vendor_branding),
        email = COALESCE(?, email),
        phone = COALESCE(?, phone),
        address = COALESCE(?, address),
        website = COALESCE(?, website)
      WHERE id = ?
    `).run(
      data.name ?? null,
      data.crmTitle ?? null,
      data.shortName ?? null,
      data.institutionType ?? null,
      data.affiliationBoard ?? null,
      data.customDomain ?? null,
      data.primaryColor ?? null,
      data.accentColor ?? null,
      data.receiptFooter ?? null,
      data.showVendorBranding === undefined ? null : data.showVendorBranding ? 1 : 0,
      data.email ?? null,
      data.phone ?? null,
      data.address ?? null,
      data.website ?? null,
      targetId,
    );

    const updated = db.prepare('SELECT * FROM organizations WHERE id = ?').get(targetId) as OrganizationRow;
    res.json({ item: formatDualBranding(updated).tenant });
  }),
);

organizationsRouter.post(
  '/logo',
  requireTenant,
  requireRoles('super_admin'),
  uploadLogoMiddleware.single('file'),
  asyncHandler((req, res) => {
    if (!req.file) throw new AppError('Logo image file is required', 400, 'FILE_REQUIRED');
    const db = getDb();
    db.prepare('UPDATE organizations SET logo_path = ? WHERE id = ?').run(req.file.path, req.tenantId);
    const updated = db.prepare('SELECT * FROM organizations WHERE id = ?').get(req.tenantId) as OrganizationRow;
    res.json({ item: formatDualBranding(updated).tenant });
  }),
);

// Branches
organizationsRouter.get(
  '/branches',
  requireTenant,
  asyncHandler((req, res) => {
    const items = getDb()
      .prepare('SELECT * FROM branches WHERE organization_id = ? ORDER BY is_main DESC, name ASC')
      .all(req.tenantId);
    res.json({ items });
  }),
);

organizationsRouter.post(
  '/branches',
  requireTenant,
  requireRoles('super_admin'),
  asyncHandler((req, res) => {
    const schema = z.object({
      name: z.string().min(2),
      code: z.string().min(2),
      isMain: z.boolean().optional(),
      phone: z.string().optional(),
      email: z.string().email().optional().or(z.literal('')),
      address: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const id = uuidv4();
    withTransaction((db) => {
      if (data.isMain) {
        db.prepare('UPDATE branches SET is_main = 0 WHERE organization_id = ?').run(req.tenantId);
      }
      db.prepare(`
        INSERT INTO branches (id, organization_id, name, code, is_main, phone, email, address)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, req.tenantId, data.name.trim(), data.code.trim().toUpperCase(), data.isMain ? 1 : 0, data.phone || null, data.email || null, data.address || null);
    });
    const item = getDb().prepare('SELECT * FROM branches WHERE id = ?').get(id);
    res.status(201).json({ item });
  }),
);

// Academic Sessions
organizationsRouter.get(
  '/sessions',
  requireTenant,
  asyncHandler((req, res) => {
    const items = getDb()
      .prepare('SELECT * FROM academic_sessions WHERE organization_id = ? ORDER BY is_active DESC, start_date DESC')
      .all(req.tenantId);
    res.json({ items });
  }),
);

organizationsRouter.post(
  '/sessions',
  requireTenant,
  requireRoles('super_admin'),
  asyncHandler((req, res) => {
    const schema = z.object({
      name: z.string().min(4),
      startDate: z.string().min(8),
      endDate: z.string().min(8),
      isActive: z.boolean().optional(),
    });
    const data = schema.parse(req.body);
    const id = uuidv4();
    withTransaction((db) => {
      if (data.isActive) {
        db.prepare('UPDATE academic_sessions SET is_active = 0 WHERE organization_id = ?').run(req.tenantId);
      }
      db.prepare(`
        INSERT INTO academic_sessions (id, organization_id, name, start_date, end_date, is_active)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(id, req.tenantId, data.name.trim(), data.startDate, data.endDate, data.isActive ? 1 : 0);
    });
    res.status(201).json({ item: getDb().prepare('SELECT * FROM academic_sessions WHERE id = ?').get(id) });
  }),
);

organizationsRouter.patch(
  '/sessions/:id/activate',
  requireTenant,
  requireRoles('super_admin'),
  asyncHandler((req, res) => {
    withTransaction((db) => {
      const existing = db
        .prepare('SELECT id FROM academic_sessions WHERE id = ? AND organization_id = ?')
        .get(req.params.id, req.tenantId);
      if (!existing) throw new NotFoundError('Academic session not found');
      db.prepare('UPDATE academic_sessions SET is_active = 0 WHERE organization_id = ?').run(req.tenantId);
      db.prepare('UPDATE academic_sessions SET is_active = 1 WHERE id = ?').run(req.params.id);
    });
    res.json({ item: getDb().prepare('SELECT * FROM academic_sessions WHERE id = ?').get(req.params.id) });
  }),
);

// Staff Users & RBAC Accounts
organizationsRouter.get(
  '/permissions-catalog',
  requireTenant,
  requirePermission('users.manage'),
  asyncHandler((_req, res) => {
    res.json({
      modules: EDU_MODULES,
      permissions: EDU_PERMISSIONS,
      presets: ROLE_PRESETS,
    });
  }),
);

function serializeManagedUser(row: {
  id: string;
  organization_id: string | null;
  branch_id: string | null;
  email: string;
  full_name: string;
  role: UserRole;
  modules_json: string | null;
  permissions_json: string | null;
  phone: string | null;
  is_active: number;
  created_at: string;
}) {
  const access = resolveEffectiveAccess(row.role, row.modules_json, row.permissions_json);
  return {
    id: row.id,
    organization_id: row.organization_id,
    branch_id: row.branch_id,
    email: row.email,
    full_name: row.full_name,
    role: row.role,
    modules: access.modules,
    permissions: access.permissions,
    phone: row.phone,
    is_active: row.is_active,
    created_at: row.created_at,
  };
}

organizationsRouter.get(
  '/users',
  requireTenant,
  requirePermission('users.manage'),
  asyncHandler((req, res) => {
    const rows = getDb()
      .prepare(
        `SELECT id, organization_id, branch_id, email, full_name, role, modules_json, permissions_json, phone, is_active, created_at
         FROM users WHERE organization_id = ? ORDER BY created_at DESC`,
      )
      .all(req.tenantId) as Parameters<typeof serializeManagedUser>[0][];
    res.json({ items: rows.map(serializeManagedUser) });
  }),
);

organizationsRouter.post(
  '/users',
  requireTenant,
  requirePermission('users.manage'),
  asyncHandler((req, res) => {
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(6),
      fullName: z.string().min(2),
      role: z.enum(['org_admin', 'accountant', 'hr_manager', 'teacher', 'admissions_counselor', 'staff']).default('staff'),
      modules: z.array(z.string()).optional(),
      permissions: z.array(z.string()).optional(),
      branchId: z.string().optional(),
      phone: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const id = uuidv4();

    let access: { modules: string[]; permissions: string[] };
    if (data.role === 'org_admin') {
      access = { modules: [...ALL_MODULE_IDS], permissions: [...ALL_PERMISSION_IDS] };
    } else if (data.modules !== undefined || data.permissions !== undefined) {
      access = sanitizeModulesAndPermissions(data.modules ?? [], data.permissions ?? []);
    } else {
      const preset = ROLE_PRESETS[data.role] || ROLE_PRESETS.staff;
      access = { modules: [...preset.modules], permissions: [...preset.permissions] };
    }

    getDb()
      .prepare(`
        INSERT INTO users (
          id, organization_id, branch_id, email, password_hash, full_name,
          role, modules_json, permissions_json, phone, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      `)
      .run(
        id,
        req.tenantId,
        data.branchId || null,
        data.email.trim().toLowerCase(),
        bcrypt.hashSync(data.password, 10),
        data.fullName.trim(),
        data.role,
        JSON.stringify(access.modules),
        JSON.stringify(access.permissions),
        data.phone || null,
      );
    const row = getDb()
      .prepare(
        'SELECT id, organization_id, branch_id, email, full_name, role, modules_json, permissions_json, phone, is_active, created_at FROM users WHERE id = ?',
      )
      .get(id) as Parameters<typeof serializeManagedUser>[0];
    res.status(201).json({ item: serializeManagedUser(row) });
  }),
);

organizationsRouter.patch(
  '/users/:id',
  requireTenant,
  requirePermission('users.manage'),
  asyncHandler((req, res) => {
    const schema = z.object({
      role: z.enum(['org_admin', 'accountant', 'hr_manager', 'teacher', 'admissions_counselor', 'staff']).optional(),
      modules: z.array(z.string()).optional(),
      permissions: z.array(z.string()).optional(),
      isActive: z.boolean().optional(),
      fullName: z.string().min(2).optional(),
      phone: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const db = getDb();
    const existing = db
      .prepare('SELECT id, role, modules_json, permissions_json FROM users WHERE id = ? AND organization_id = ?')
      .get(req.params.id, req.tenantId) as
      | { id: string; role: UserRole; modules_json: string; permissions_json: string }
      | undefined;
    if (!existing) throw new NotFoundError('User not found in organization');

    const effectiveRole = data.role ?? existing.role;
    let modulesJson: string | null = null;
    let permsJson: string | null = null;
    if (effectiveRole === 'org_admin') {
      modulesJson = JSON.stringify(ALL_MODULE_IDS);
      permsJson = JSON.stringify(ALL_PERMISSION_IDS);
    } else if (data.modules !== undefined || data.permissions !== undefined) {
      const sanitized = sanitizeModulesAndPermissions(
        data.modules ?? (JSON.parse(existing.modules_json || '[]') as string[]),
        data.permissions ?? (JSON.parse(existing.permissions_json || '[]') as string[]),
      );
      modulesJson = JSON.stringify(sanitized.modules);
      permsJson = JSON.stringify(sanitized.permissions);
    }

    db.prepare(`
      UPDATE users SET
        role = COALESCE(?, role),
        modules_json = COALESCE(?, modules_json),
        permissions_json = COALESCE(?, permissions_json),
        is_active = COALESCE(?, is_active),
        full_name = COALESCE(?, full_name),
        phone = COALESCE(?, phone)
      WHERE id = ? AND organization_id = ?
    `).run(
      data.role ?? null,
      modulesJson,
      permsJson,
      data.isActive === undefined ? null : data.isActive ? 1 : 0,
      data.fullName ?? null,
      data.phone ?? null,
      req.params.id,
      req.tenantId,
    );
    const row = db
      .prepare(
        'SELECT id, organization_id, branch_id, email, full_name, role, modules_json, permissions_json, phone, is_active, created_at FROM users WHERE id = ?',
      )
      .get(req.params.id) as Parameters<typeof serializeManagedUser>[0];
    res.json({ item: serializeManagedUser(row) });
  }),
);

organizationsRouter.post(
  '/users/:id/reset-password',
  requireTenant,
  requirePermission('users.manage'),
  asyncHandler((req, res) => {
    const schema = z.object({ newPassword: z.string().min(6) });
    const { newPassword } = schema.parse(req.body);
    const db = getDb();
    const info = db
      .prepare('UPDATE users SET password_hash = ? WHERE id = ? AND organization_id = ?')
      .run(bcrypt.hashSync(newPassword, 10), req.params.id, req.tenantId);
    if (info.changes === 0) throw new NotFoundError('User not found in organization');
    res.json({ message: 'Password reset successfully' });
  }),
);
