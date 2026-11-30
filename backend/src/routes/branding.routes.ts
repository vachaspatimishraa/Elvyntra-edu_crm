import fs from 'node:fs';
import { Router } from 'express';
import { getPlatformBrand } from '../config/platform.js';
import { getDb } from '../db/connection.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { formatDualBranding, type OrganizationRow } from '../utils/branding.js';
import { NotFoundError } from '../utils/errors.js';
import { safeResolveUploadPath } from '../utils/validation.js';

export const brandingRouter = Router();

brandingRouter.get(
  '/',
  asyncHandler((req, res) => {
    const db = getDb();
    const platform = getPlatformBrand();
    const orgCode = String(req.query.orgCode || platform.defaultOrgCode || '').trim();
    const domain = String(req.query.domain || req.headers.host || '')
      .split(':')[0]
      .trim()
      .toLowerCase();

    let org: OrganizationRow | undefined;
    if (orgCode) {
      org = db
        .prepare("SELECT * FROM organizations WHERE UPPER(code) = UPPER(?) AND status = 'active'")
        .get(orgCode) as OrganizationRow | undefined;
    } else if (domain && domain !== 'localhost' && domain !== '127.0.0.1') {
      org = db
        .prepare("SELECT * FROM organizations WHERE LOWER(custom_domain) = ? AND status = 'active'")
        .get(domain) as OrganizationRow | undefined;
    }

    res.json(formatDualBranding(org || null));
  }),
);

brandingRouter.get(
  '/logo/:orgId',
  asyncHandler((req, res) => {
    const org = getDb()
      .prepare("SELECT logo_path FROM organizations WHERE id = ? AND status = 'active'")
      .get(req.params.orgId) as { logo_path: string | null } | undefined;
    const resolved = safeResolveUploadPath(org?.logo_path);
    if (!resolved || !fs.existsSync(resolved)) {
      throw new NotFoundError('Organization logo not found');
    }
    res.sendFile(resolved);
  }),
);
