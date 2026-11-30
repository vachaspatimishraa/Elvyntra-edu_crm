import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { resolveEffectiveAccess } from '../config/permissions.js';
import { getDb } from '../db/connection.js';
import { requireAuth, signAuthToken } from '../middleware/auth.js';
import type { UserRole } from '../types/express.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { formatDualBranding, type OrganizationRow } from '../utils/branding.js';
import { AppError, ForbiddenError, UnauthorizedError } from '../utils/errors.js';

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(4).max(200),
});

function buildSessionContext(userId: string, preferredOrgId?: string) {
  const db = getDb();
  const user = db
    .prepare(
      `SELECT id, organization_id, branch_id, email, full_name, role, modules_json, permissions_json, phone, is_active
       FROM users WHERE id = ?`,
    )
    .get(userId) as {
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
  };
  const access = resolveEffectiveAccess(user.role, user.modules_json, user.permissions_json);

  let organizations: OrganizationRow[] = [];
  if (user.role === 'super_admin') {
    organizations = db
      .prepare('SELECT * FROM organizations ORDER BY name ASC')
      .all() as OrganizationRow[];
  } else if (user.organization_id) {
    const org = db
      .prepare('SELECT * FROM organizations WHERE id = ?')
      .get(user.organization_id) as OrganizationRow | undefined;
    if (!org || org.status !== 'active') {
      throw new ForbiddenError('Organization account is suspended. Contact platform support.');
    }
    organizations = [org];
  }

  const activeOrg =
    (preferredOrgId ? organizations.find((o) => o.id === preferredOrgId) : undefined) ||
    organizations.find((o) => o.id === user.organization_id) ||
    organizations[0] ||
    null;

  const branches = activeOrg
    ? db
        .prepare('SELECT * FROM branches WHERE organization_id = ? ORDER BY is_main DESC, name ASC')
        .all(activeOrg.id)
    : [];

  const sessions = activeOrg
    ? db
        .prepare('SELECT * FROM academic_sessions WHERE organization_id = ? ORDER BY is_active DESC, start_date DESC')
        .all(activeOrg.id)
    : [];

  return {
    user: {
      id: user.id,
      organizationId: user.organization_id,
      branchId: user.branch_id,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
      modules: access.modules,
      permissions: access.permissions,
      phone: user.phone,
    },
    activeOrganization: activeOrg ? formatDualBranding(activeOrg).tenant : null,
    branding: formatDualBranding(activeOrg),
    organizations: organizations.map((o) => formatDualBranding(o).tenant),
    branches,
    sessions,
  };
}

authRouter.post(
  '/login',
  asyncHandler(async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const db = getDb();
    const user = db
      .prepare('SELECT id, organization_id, role, password_hash, is_active, token_version FROM users WHERE LOWER(email) = LOWER(?)')
      .get(email.trim()) as
      | {
          id: string;
          organization_id: string | null;
          role: UserRole;
          password_hash: string;
          is_active: number;
          token_version: number;
        }
      | undefined;

    if (!user || user.is_active !== 1 || !(await bcrypt.compare(password, user.password_hash))) {
      throw new UnauthorizedError('Invalid email or password');
    }

    if (user.role !== 'super_admin' && user.organization_id) {
      const orgRow = db
        .prepare('SELECT status FROM organizations WHERE id = ?')
        .get(user.organization_id) as { status: string } | undefined;
      if (!orgRow || orgRow.status !== 'active') {
        throw new UnauthorizedError('Organization account is suspended. Contact platform support.');
      }
    }

    const token = signAuthToken({
      id: user.id,
      role: user.role,
      organizationId: user.organization_id,
      tokenVersion: user.token_version,
    });

    const context = buildSessionContext(user.id);
    res.json({ token, ...context });
  }),
);

authRouter.get(
  '/me',
  requireAuth,
  asyncHandler((req, res) => {
    const preferredOrgId = typeof req.headers['x-organization-id'] === 'string'
      ? req.headers['x-organization-id'].trim()
      : undefined;
    res.json(buildSessionContext(req.user!.id, preferredOrgId));
  }),
);

authRouter.post(
  '/change-password',
  requireAuth,
  asyncHandler(async (req, res) => {
    const schema = z.object({
      currentPassword: z.string().min(4).max(200),
      newPassword: z.string().min(6).max(200),
    });
    const { currentPassword, newPassword } = schema.parse(req.body);
    const db = getDb();
    const row = db
      .prepare('SELECT id, role, organization_id, password_hash, token_version FROM users WHERE id = ?')
      .get(req.user!.id) as
      | {
          id: string;
          role: UserRole;
          organization_id: string | null;
          password_hash: string;
          token_version: number;
        }
      | undefined;
    if (!row) {
      throw new UnauthorizedError('Account not found');
    }

    if (!(await bcrypt.compare(currentPassword, row.password_hash))) {
      throw new AppError('Current password is incorrect', 400, 'INVALID_PASSWORD');
    }

    const hash = await bcrypt.hash(newPassword, 10);
    const nextTv = (row.token_version ?? 1) + 1;
    db.prepare('UPDATE users SET password_hash = ?, token_version = ? WHERE id = ?').run(hash, nextTv, req.user!.id);

    const token = signAuthToken({
      id: row.id,
      role: row.role,
      organizationId: row.organization_id,
      tokenVersion: nextTv,
    });
    res.json({ message: 'Password updated successfully', token });
  }),
);
