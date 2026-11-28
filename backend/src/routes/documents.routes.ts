import fs from 'node:fs';
import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { userHasPermission } from '../config/permissions.js';
import { getDb } from '../db/connection.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import { requireTenant } from '../middleware/tenant.js';
import { uploadDocumentMiddleware } from '../middleware/upload.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError, ForbiddenError, NotFoundError } from '../utils/errors.js';

export const documentsRouter = Router();
documentsRouter.use(requireAuth, requireTenant);

documentsRouter.get(
  '/',
  asyncHandler((req, res) => {
    const entityType = typeof req.query.entityType === 'string' ? req.query.entityType : null;
    const entityId = typeof req.query.entityId === 'string' ? req.query.entityId : null;
    const status = typeof req.query.status === 'string' ? req.query.status : null;

    const params: unknown[] = [req.tenantId];
    let sql = `
      SELECT d.*, u.full_name AS verified_by_name
      FROM documents d
      LEFT JOIN users u ON u.id = d.verified_by
      WHERE d.organization_id = ?
    `;
    if (entityType) {
      sql += ' AND d.entity_type = ?';
      params.push(entityType);
    }
    if (entityId) {
      sql += ' AND d.entity_id = ?';
      params.push(entityId);
    }
    if (status) {
      sql += ' AND d.verification_status = ?';
      params.push(status);
    }
    sql += ' ORDER BY d.created_at DESC';
    res.json({ items: getDb().prepare(sql).all(...params) });
  }),
);

documentsRouter.post(
  '/upload',
  requirePermission('students.documents.manage', 'employees.documents.manage'),
  uploadDocumentMiddleware.single('file'),
  asyncHandler((req, res) => {
    const schema = z.object({
      entityType: z.enum(['student', 'employee']),
      entityId: z.string().min(1),
      docType: z.string().min(2),
      title: z.string().min(2),
      expiryDate: z.string().optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      throw parsed.error;
    }

    if (!req.file) {
      throw new AppError('Document file is required', 400, 'FILE_REQUIRED');
    }

    const data = parsed.data;
    const neededPerm = data.entityType === 'student' ? 'students.documents.manage' : 'employees.documents.manage';
    if (!userHasPermission(req.user!, neededPerm)) {
      fs.unlinkSync(req.file.path);
      throw new ForbiddenError(`Missing permission: ${neededPerm}`);
    }

    const db = getDb();
    const targetTable = data.entityType === 'student' ? 'students' : 'employees';
    const targetExists = db
      .prepare(`SELECT id FROM ${targetTable} WHERE id = ? AND organization_id = ?`)
      .get(data.entityId, req.tenantId);

    if (!targetExists) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      throw new NotFoundError(`${data.entityType} not found in this organization`);
    }

    const id = uuidv4();
    db.prepare(`
      INSERT INTO documents (
        id, organization_id, entity_type, entity_id, doc_type, title,
        file_name, stored_path, mime_type, file_size_bytes, verification_status,
        expiry_date, uploaded_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `).run(
      id,
      req.tenantId,
      data.entityType,
      data.entityId,
      data.docType.trim(),
      data.title.trim(),
      req.file.originalname,
      req.file.path,
      req.file.mimetype,
      req.file.size,
      data.expiryDate || null,
      req.user!.id,
    );

    res.status(201).json({ item: db.prepare('SELECT * FROM documents WHERE id = ?').get(id) });
  }),
);

documentsRouter.get(
  '/:id/download',
  asyncHandler((req, res) => {
    const doc = getDb()
      .prepare('SELECT * FROM documents WHERE id = ? AND organization_id = ?')
      .get(req.params.id, req.tenantId) as
      | { file_name: string; stored_path: string; mime_type: string }
      | undefined;
    if (!doc) throw new NotFoundError('Document not found');
    if (!fs.existsSync(doc.stored_path)) throw new NotFoundError('Stored file missing on disk');

    res.setHeader('Content-Type', doc.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${doc.file_name.replace(/"/g, '')}"`);
    res.sendFile(doc.stored_path);
  }),
);

documentsRouter.patch(
  '/:id/verify',
  requirePermission('students.documents.verify', 'employees.documents.verify'),
  asyncHandler((req, res) => {
    const schema = z.object({
      status: z.enum(['verified', 'rejected']),
      rejectionReason: z.string().optional(),
    });
    const data = schema.parse(req.body);
    if (data.status === 'rejected' && !data.rejectionReason?.trim()) {
      throw new AppError('rejectionReason is required when rejecting a document', 400, 'REASON_REQUIRED');
    }

    const db = getDb();
    const doc = db
      .prepare('SELECT * FROM documents WHERE id = ? AND organization_id = ?')
      .get(req.params.id, req.tenantId) as { id: string; entity_type: string } | undefined;
    if (!doc) throw new NotFoundError('Document not found');

    const neededPerm = doc.entity_type === 'student' ? 'students.documents.verify' : 'employees.documents.verify';
    if (!userHasPermission(req.user!, neededPerm)) {
      throw new ForbiddenError(`Missing permission: ${neededPerm}`);
    }

    db.prepare(`
      UPDATE documents SET
        verification_status = ?,
        rejection_reason = ?,
        verified_by = ?,
        verified_at = datetime('now')
      WHERE id = ? AND organization_id = ?
    `).run(data.status, data.status === 'rejected' ? data.rejectionReason!.trim() : null, req.user!.id, req.params.id, req.tenantId);

    res.json({ item: db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id) });
  }),
);

documentsRouter.delete(
  '/:id',
  requirePermission('students.documents.verify', 'employees.documents.verify'),
  asyncHandler((req, res) => {
    const db = getDb();
    const doc = db
      .prepare('SELECT id, stored_path, entity_type FROM documents WHERE id = ? AND organization_id = ?')
      .get(req.params.id, req.tenantId) as { id: string; stored_path: string; entity_type: string } | undefined;
    if (!doc) throw new NotFoundError('Document not found');
    const neededPerm = doc.entity_type === 'student' ? 'students.documents.verify' : 'employees.documents.verify';
    if (!userHasPermission(req.user!, neededPerm)) {
      throw new ForbiddenError(`Missing permission: ${neededPerm}`);
    }

    db.prepare('DELETE FROM documents WHERE id = ? AND organization_id = ?').run(req.params.id, req.tenantId);
    if (fs.existsSync(doc.stored_path)) {
      fs.unlinkSync(doc.stored_path);
    }
    res.json({ deleted: true });
  }),
);
