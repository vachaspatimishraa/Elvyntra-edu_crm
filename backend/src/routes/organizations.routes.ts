import path from 'node:path';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import {
  ALL_MODULE_IDS,
  ALL_PERMISSION_IDS,
  ASSIGNABLE_ROLE_PRESETS,
  EDU_MODULES,
  EDU_PERMISSIONS,
  ROLE_PRESETS,
  isAdminRole,
  resolveEffectiveAccess,
  sanitizeModulesAndPermissions,
} from '../config/permissions.js';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth, signAuthToken } from '../middleware/auth.js';
import { requirePermission, requireRoles } from '../middleware/rbac.js';
import type { AuthUser, UserRole } from '../types/express.js';
import { requireTenant } from '../middleware/tenant.js';
import { uploadLogoMiddleware } from '../middleware/upload.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { formatDualBranding, type OrganizationRow } from '../utils/branding.js';
import { AppError, ForbiddenError, NotFoundError } from '../utils/errors.js';
import { buildPaginatedResponse, parsePagination } from '../utils/pagination.js';
import { assertOrgScoped, matchesMagicBytes, unlinkSafe } from '../utils/validation.js';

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
  adminPassword: z.string().min(6).max(200).optional(),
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
  asyncHandler(async (req, res) => {
    const data = createOrgSchema.parse(req.body);
    if ((data.adminEmail && !data.adminPassword) || (!data.adminEmail && data.adminPassword)) {
      throw new AppError(
        'Both adminEmail and adminPassword are required when creating an initial org admin',
        400,
        'INVALID_ADMIN_FIELDS',
      );
    }
    const orgId = uuidv4();
    const branchId = uuidv4();
    const sessionId = uuidv4();
    const adminPasswordHash =
      data.adminEmail && data.adminPassword ? await bcrypt.hash(data.adminPassword, 10) : null;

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

      if (data.adminEmail && adminPasswordHash) {
        db.prepare(`
          INSERT INTO users (id, organization_id, branch_id, email, password_hash, full_name, role)
          VALUES (?, ?, ?, ?, ?, ?, 'org_admin')
        `).run(
          uuidv4(),
          orgId,
          branchId,
          data.adminEmail.trim().toLowerCase(),
          adminPasswordHash,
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

    const patchSchema = createOrgSchema.partial().extend({
      status: z.enum(['active', 'suspended']).optional(),
    });
    const data = patchSchema.parse(req.body);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM organizations WHERE id = ?').get(targetId) as OrganizationRow | undefined;
    if (!existing) throw new NotFoundError('Organization not found');

    const nextNullable = (val: string | undefined, prev: string | null) =>
      val === undefined ? prev : val.trim() || null;

    db.prepare(`
      UPDATE organizations SET
        name = COALESCE(?, name),
        crm_title = COALESCE(?, crm_title),
        short_name = ?,
        institution_type = COALESCE(?, institution_type),
        affiliation_board = ?,
        custom_domain = ?,
        primary_color = COALESCE(?, primary_color),
        accent_color = COALESCE(?, accent_color),
        receipt_footer = ?,
        show_vendor_branding = COALESCE(?, show_vendor_branding),
        email = ?,
        phone = ?,
        address = ?,
        website = ?,
        status = COALESCE(?, status)
      WHERE id = ?
    `).run(
      data.name?.trim() ?? null,
      data.crmTitle?.trim() ?? null,
      nextNullable(data.shortName, existing.short_name),
      data.institutionType ?? null,
      nextNullable(data.affiliationBoard, existing.affiliation_board),
      nextNullable(data.customDomain, existing.custom_domain),
      data.primaryColor ?? null,
      data.accentColor ?? null,
      nextNullable(data.receiptFooter, existing.receipt_footer),
      data.showVendorBranding === undefined ? null : data.showVendorBranding ? 1 : 0,
      nextNullable(data.email, existing.email),
      nextNullable(data.phone, existing.phone),
      nextNullable(data.address, existing.address),
      nextNullable(data.website, existing.website),
      data.status ?? null,
      targetId,
    );

    const updated = db.prepare('SELECT * FROM organizations WHERE id = ?').get(targetId) as OrganizationRow;
    res.json({ item: formatDualBranding(updated).tenant });
  }),
);

organizationsRouter.delete(
  '/:id',
  requireRoles('super_admin'),
  asyncHandler((req, res) => {
    const targetId = req.params.id;
    const db = getDb();
    const existing = db.prepare('SELECT id, code, name, logo_path FROM organizations WHERE id = ?').get(targetId) as
      | { id: string; code: string; name: string; logo_path: string | null }
      | undefined;
    if (!existing) throw new NotFoundError('Organization not found');

    const totalOrgs = (db.prepare('SELECT COUNT(*) as cnt FROM organizations').get() as { cnt: number }).cnt;
    if (totalOrgs <= 1) {
      throw new AppError('Cannot delete the last remaining organization account', 400, 'CANNOT_DELETE_LAST_ORG');
    }

    const docPaths = (
      db.prepare('SELECT stored_path FROM documents WHERE organization_id = ?').all(targetId) as Array<{ stored_path: string }>
    ).map((d) => d.stored_path);

    withTransaction((tx) => {
      // Preserve super_admin accounts if any were associated with this tenant
      tx.prepare("UPDATE users SET organization_id = NULL WHERE role = 'super_admin' AND organization_id = ?").run(targetId);
      tx.prepare('DELETE FROM organizations WHERE id = ?').run(targetId);
    });

    for (const filePath of [...docPaths, existing.logo_path]) {
      unlinkSafe(filePath);
    }

    res.json({ message: 'Organization account permanently deleted', deletedId: targetId });
  }),
);

organizationsRouter.post(
  '/logo',
  requireTenant,
  requireRoles('super_admin'),
  uploadLogoMiddleware.single('file'),
  asyncHandler((req, res) => {
    if (!req.file) throw new AppError('Logo image file is required', 400, 'FILE_REQUIRED');
    const ext = path.extname(req.file.originalname).toLowerCase();
    if (!matchesMagicBytes(req.file.path, ext)) {
      unlinkSafe(req.file.path);
      throw new AppError('Logo image contents do not match its declared extension', 400, 'INVALID_FILE_SIGNATURE');
    }
    const db = getDb();
    const prev = db.prepare('SELECT logo_path FROM organizations WHERE id = ?').get(req.tenantId) as
      | { logo_path: string | null }
      | undefined;
    db.prepare('UPDATE organizations SET logo_path = ? WHERE id = ?').run(req.file.path, req.tenantId);
    if (prev?.logo_path && prev.logo_path !== req.file.path) {
      unlinkSafe(prev.logo_path);
    }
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
      presets: ASSIGNABLE_ROLE_PRESETS,
    });
  }),
);

function serializeManagedUser(row: {
  id: string;
  organization_id: string | null;
  branch_id: string | null;
  branch_name?: string | null;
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
    branch_name: row.branch_name ?? null,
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

function assertActorCanTouchUser(actor: AuthUser, targetRole: UserRole): void {
  if (targetRole === 'super_admin' && actor.role !== 'super_admin') {
    throw new ForbiddenError('Only Super Admin can modify a Super Admin account');
  }
  if (targetRole === 'org_admin' && !isAdminRole(actor.role)) {
    throw new ForbiddenError('Only an Organization Admin or Super Admin can manage an Admin account');
  }
}

function assertActorCanAssignRoleAndAccess(
  actor: AuthUser,
  nextRole: UserRole,
  access: { modules: string[]; permissions: string[] },
): void {
  if (isAdminRole(actor.role)) return;
  if (nextRole === 'org_admin' || nextRole === 'super_admin') {
    throw new ForbiddenError('Only an Organization Admin or Super Admin can assign the Admin role');
  }
  const actorMods = new Set(actor.modules);
  const actorPerms = new Set(actor.permissions);
  if (access.modules.some((m) => !actorMods.has(m)) || access.permissions.some((p) => !actorPerms.has(p))) {
    throw new ForbiddenError('You cannot grant modules or permissions that your account does not hold');
  }
}

organizationsRouter.get(
  '/users',
  requireTenant,
  requirePermission('users.manage'),
  asyncHandler((req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : null;
    const roleFilter = typeof req.query.role === 'string' && req.query.role.trim() ? req.query.role.trim() : null;
    const statusFilter = typeof req.query.status === 'string' && req.query.status.trim() ? req.query.status.trim() : null;
    const paging = parsePagination(req.query as Record<string, unknown>, 100, 500);

    const params: unknown[] = [req.tenantId];
    let whereSql = 'WHERE u.organization_id = ?';
    if (req.user!.role !== 'super_admin') {
      whereSql += " AND u.role != 'super_admin'";
    }
    if (roleFilter) {
      whereSql += ' AND u.role = ?';
      params.push(roleFilter);
    }
    if (statusFilter === 'active') {
      whereSql += ' AND u.is_active = 1';
    } else if (statusFilter === 'suspended' || statusFilter === 'inactive') {
      whereSql += ' AND u.is_active = 0';
    }
    if (search) {
      whereSql += ' AND (u.full_name LIKE ? OR u.email LIKE ? OR u.phone LIKE ? OR u.role LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }

    const db = getDb();
    const total = (db.prepare(`SELECT COUNT(*) AS cnt FROM users u ${whereSql}`).get(...params) as { cnt: number }).cnt;
    const rows = db
      .prepare(
        `SELECT u.id, u.organization_id, u.branch_id, b.name AS branch_name, u.email, u.full_name, u.role,
                u.modules_json, u.permissions_json, u.phone, u.is_active, u.created_at
         FROM users u
         LEFT JOIN branches b ON b.id = u.branch_id
         ${whereSql}
         ORDER BY u.created_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, paging.limit, paging.offset) as Parameters<typeof serializeManagedUser>[0][];
    res.json(buildPaginatedResponse(rows.map(serializeManagedUser), total, paging));
  }),
);

organizationsRouter.post(
  '/users',
  requireTenant,
  requirePermission('users.manage'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      email: z.string().email().max(200),
      password: z.string().min(6).max(200),
      fullName: z.string().min(2).max(160),
      role: z.enum(['org_admin', 'accountant', 'hr_manager', 'admissions_counselor', 'staff']).default('staff'),
      modules: z.array(z.string().max(64)).max(32).optional(),
      permissions: z.array(z.string().max(64)).max(128).optional(),
      branchId: z.string().nullable().optional(),
      phone: z.string().max(40).optional(),
    });
    const data = schema.parse(req.body);
    const db = getDb();
    assertOrgScoped(db, 'branches', data.branchId ?? undefined, req.tenantId!, 'Branch');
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

    assertActorCanAssignRoleAndAccess(req.user!, data.role, access);

    const passwordHash = await bcrypt.hash(data.password, 10);
    db.prepare(`
      INSERT INTO users (
        id, organization_id, branch_id, email, password_hash, full_name,
        role, modules_json, permissions_json, phone, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(
      id,
      req.tenantId,
      data.branchId || null,
      data.email.trim().toLowerCase(),
      passwordHash,
      data.fullName.trim(),
      data.role,
      JSON.stringify(access.modules),
      JSON.stringify(access.permissions),
      data.phone?.trim() || null,
    );
    const row = db
      .prepare(
        `SELECT u.id, u.organization_id, u.branch_id, b.name AS branch_name, u.email, u.full_name, u.role,
                u.modules_json, u.permissions_json, u.phone, u.is_active, u.created_at
         FROM users u LEFT JOIN branches b ON b.id = u.branch_id WHERE u.id = ?`,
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
      role: z.enum(['org_admin', 'accountant', 'hr_manager', 'admissions_counselor', 'staff']).optional(),
      modules: z.array(z.string().max(64)).max(32).optional(),
      permissions: z.array(z.string().max(64)).max(128).optional(),
      isActive: z.boolean().optional(),
      branchId: z.string().nullable().optional(),
      fullName: z.string().min(2).max(160).optional(),
      phone: z.string().max(40).optional(),
    });
    const data = schema.parse(req.body);
    const db = getDb();
    const existing = db
      .prepare('SELECT id, role, modules_json, permissions_json, token_version, branch_id FROM users WHERE id = ? AND organization_id = ?')
      .get(req.params.id, req.tenantId) as
      | { id: string; role: UserRole; modules_json: string; permissions_json: string; token_version: number; branch_id: string | null }
      | undefined;
    if (!existing) throw new NotFoundError('User not found in organization');
    assertActorCanTouchUser(req.user!, existing.role);

    if (data.branchId) {
      assertOrgScoped(db, 'branches', data.branchId, req.tenantId!, 'Branch');
    }

    const effectiveRole = data.role ?? existing.role;
    let modulesJson: string | null = null;
    let permsJson: string | null = null;
    let nextAccessForCheck: { modules: string[]; permissions: string[] };

    if (effectiveRole === 'org_admin') {
      nextAccessForCheck = { modules: [...ALL_MODULE_IDS], permissions: [...ALL_PERMISSION_IDS] };
      modulesJson = JSON.stringify(nextAccessForCheck.modules);
      permsJson = JSON.stringify(nextAccessForCheck.permissions);
    } else if (data.modules !== undefined || data.permissions !== undefined) {
      const currentEffective = resolveEffectiveAccess(effectiveRole, existing.modules_json, existing.permissions_json);
      nextAccessForCheck = sanitizeModulesAndPermissions(
        data.modules ?? currentEffective.modules,
        data.permissions ?? currentEffective.permissions,
      );
      modulesJson = JSON.stringify(nextAccessForCheck.modules);
      permsJson = JSON.stringify(nextAccessForCheck.permissions);
    } else if (data.role !== undefined && data.role !== existing.role) {
      // Role switched without explicit permissions: reset to new role preset so old elevated perms do not linger.
      const preset = ROLE_PRESETS[effectiveRole] || ROLE_PRESETS.staff;
      nextAccessForCheck = { modules: [...preset.modules], permissions: [...preset.permissions] };
      modulesJson = JSON.stringify(nextAccessForCheck.modules);
      permsJson = JSON.stringify(nextAccessForCheck.permissions);
    } else {
      nextAccessForCheck = resolveEffectiveAccess(effectiveRole, existing.modules_json, existing.permissions_json);
    }

    assertActorCanAssignRoleAndAccess(req.user!, effectiveRole, nextAccessForCheck);

    // Prevent an admin from locking themselves out by deactivating or removing their own users.manage access
    if (existing.id === req.user!.id) {
      if (data.isActive === false) {
        throw new AppError('You cannot deactivate your own signed-in account', 400, 'CANNOT_LOCK_SELF');
      }
      if (effectiveRole !== 'org_admin' && effectiveRole !== 'super_admin') {
        if (!nextAccessForCheck.modules.includes('org_settings') || !nextAccessForCheck.permissions.includes('users.manage')) {
          throw new AppError('You cannot remove Users & Access management from your own account', 400, 'CANNOT_LOCK_SELF');
        }
      }
    }

    const nextBranchId = data.branchId === undefined ? existing.branch_id : data.branchId;
    const revokeTokens = data.isActive === false ? (existing.token_version ?? 1) + 1 : existing.token_version ?? 1;

    db.prepare(`
      UPDATE users SET
        role = COALESCE(?, role),
        modules_json = COALESCE(?, modules_json),
        permissions_json = COALESCE(?, permissions_json),
        is_active = COALESCE(?, is_active),
        branch_id = ?,
        full_name = COALESCE(?, full_name),
        phone = COALESCE(?, phone),
        token_version = ?
      WHERE id = ? AND organization_id = ?
    `).run(
      data.role ?? null,
      modulesJson,
      permsJson,
      data.isActive === undefined ? null : data.isActive ? 1 : 0,
      nextBranchId,
      data.fullName?.trim() ?? null,
      data.phone !== undefined ? (data.phone.trim() || null) : null,
      revokeTokens,
      req.params.id,
      req.tenantId,
    );
    const row = db
      .prepare(
        `SELECT u.id, u.organization_id, u.branch_id, b.name AS branch_name, u.email, u.full_name, u.role,
                u.modules_json, u.permissions_json, u.phone, u.is_active, u.created_at
         FROM users u LEFT JOIN branches b ON b.id = u.branch_id WHERE u.id = ?`,
      )
      .get(req.params.id) as Parameters<typeof serializeManagedUser>[0];
    res.json({ item: serializeManagedUser(row) });
  }),
);

organizationsRouter.post(
  '/users/:id/reset-password',
  (req, res, next) => {
    if (req.user?.role === 'super_admin') return next();
    return requireTenant(req, res, next);
  },
  requirePermission('users.manage'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      newPassword: z.string().min(6).max(200),
      currentPassword: z.string().max(200).optional(),
    });
    const { newPassword, currentPassword } = schema.parse(req.body);
    const db = getDb();
    const target = db
      .prepare('SELECT id, organization_id, role, password_hash, token_version FROM users WHERE id = ?')
      .get(req.params.id) as
      | {
          id: string;
          organization_id: string | null;
          role: UserRole;
          password_hash: string;
          token_version: number;
        }
      | undefined;

    if (!target) {
      throw new NotFoundError('User not found in organization');
    }
    if (req.user!.role !== 'super_admin' && target.organization_id !== req.tenantId) {
      throw new NotFoundError('User not found in organization');
    }
    assertActorCanTouchUser(req.user!, target.role);

    const isSelf = target.id === req.user!.id;
    if (isSelf) {
      if (!currentPassword || currentPassword.length < 4) {
        throw new AppError(
          'Current password is required to reset your own admin password',
          400,
          'CURRENT_PASSWORD_REQUIRED',
        );
      }
      if (!(await bcrypt.compare(currentPassword, target.password_hash))) {
        throw new AppError('Current password is incorrect', 400, 'INVALID_PASSWORD');
      }
    }

    const nextHash = await bcrypt.hash(newPassword, 10);
    const nextTv = (target.token_version ?? 1) + 1;
    db.prepare('UPDATE users SET password_hash = ?, token_version = ? WHERE id = ?').run(nextHash, nextTv, target.id);

    if (isSelf) {
      const token = signAuthToken({
        id: target.id,
        role: target.role,
        organizationId: target.organization_id,
        tokenVersion: nextTv,
      });
      res.json({ message: 'Password reset successfully', token });
      return;
    }

    res.json({ message: 'Password reset successfully' });
  }),
);

organizationsRouter.delete(
  '/users/:id',
  requireTenant,
  requirePermission('users.manage'),
  asyncHandler((req, res) => {
    const targetId = req.params.id;
    const db = getDb();
    const target = db
      .prepare('SELECT id, role FROM users WHERE id = ? AND organization_id = ?')
      .get(targetId, req.tenantId) as { id: string; role: UserRole } | undefined;

    if (!target) throw new NotFoundError('User not found in organization');
    if (target.id === req.user!.id) {
      throw new AppError('You cannot delete your own signed-in account', 400, 'CANNOT_DELETE_SELF');
    }
    assertActorCanTouchUser(req.user!, target.role);

    db.prepare('DELETE FROM users WHERE id = ? AND organization_id = ?').run(targetId, req.tenantId);
    res.json({ message: 'User account deleted' });
  }),
);
