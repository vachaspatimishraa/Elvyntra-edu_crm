import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { isAdminRole, userHasPermission } from '../config/permissions.js';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission, requireRoles } from '../middleware/rbac.js';
import { requireTenant } from '../middleware/tenant.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { NotFoundError } from '../utils/errors.js';
import { assertOrgScoped } from '../utils/validation.js';

export const communicationsRouter = Router();
communicationsRouter.use(requireAuth, requireTenant);

function canSeeFeeReminders(user: Express.Request['user']): boolean {
  if (!user) return false;
  if (isAdminRole(user.role)) return true;
  return ['fees.view', 'fees.payments.collect', 'fees.reminders.send'].some((p) => userHasPermission(user, p));
}

communicationsRouter.get(
  '/notices',
  asyncHandler((req, res) => {
    const items = getDb()
      .prepare(
        `SELECT n.*, u.full_name AS published_by_name, c.name AS target_cohort_name
         FROM notices n
         LEFT JOIN users u ON u.id = n.published_by
         LEFT JOIN academic_cohorts c ON c.id = n.target_cohort_id
         WHERE n.organization_id = ?
         ORDER BY n.is_pinned DESC, n.created_at DESC`,
      )
      .all(req.tenantId);
    res.json({ items });
  }),
);

communicationsRouter.post(
  '/notices',
  requireRoles('super_admin', 'org_admin'),
  asyncHandler((req, res) => {
    const schema = z.object({
      title: z.string().min(2),
      body: z.string().min(4),
      audience: z.enum(['all', 'students', 'employees', 'cohort']).optional(),
      targetCohortId: z.string().optional(),
      priority: z.enum(['normal', 'important', 'urgent']).optional(),
      isPinned: z.boolean().optional(),
      expiresAt: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const id = uuidv4();

    withTransaction((db) => {
      assertOrgScoped(db, 'academic_cohorts', data.targetCohortId, req.tenantId!, 'Target cohort');
      db.prepare(`
        INSERT INTO notices (id, organization_id, branch_id, title, body, audience, target_cohort_id, priority, is_pinned, expires_at, published_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        req.tenantId,
        req.user!.branchId,
        data.title.trim(),
        data.body.trim(),
        data.audience || 'all',
        data.targetCohortId || null,
        data.priority || 'normal',
        data.isPinned ? 1 : 0,
        data.expiresAt || null,
        req.user!.id,
      );

      db.prepare(`
        INSERT INTO notifications (id, organization_id, user_id, channel, category, title, message, reference_type, reference_id)
        VALUES (?, ?, NULL, 'in_app', 'notice', ?, ?, 'notice', ?)
      `).run(uuidv4(), req.tenantId, data.title.trim(), data.body.trim().slice(0, 140), id);
    });

    res.status(201).json({ item: getDb().prepare('SELECT * FROM notices WHERE id = ?').get(id) });
  }),
);

communicationsRouter.delete(
  '/notices/:id',
  requireRoles('super_admin', 'org_admin'),
  asyncHandler((req, res) => {
    const info = getDb().prepare('DELETE FROM notices WHERE id = ? AND organization_id = ?').run(req.params.id, req.tenantId);
    if (info.changes === 0) throw new NotFoundError('Notice not found');
    res.json({ deleted: true });
  }),
);

// Fee Due Reminders (SMS / Email / In-App simulation log)
communicationsRouter.post(
  '/fee-reminders',
  requirePermission('fees.reminders.send', 'fees.payments.collect'),
  asyncHandler((req, res) => {
    const schema = z.object({
      invoiceIds: z.array(z.string().min(1)).max(500).optional(),
      channel: z.enum(['in_app', 'sms_log', 'email_log']).optional(),
    });
    const data = schema.parse(req.body || {});
    const channel = data.channel || 'sms_log';

    const sentCount = withTransaction((db) => {
      let sql = `
        SELECT fi.id, fi.invoice_no, fi.due_date,
               ROUND(fi.total_amount - fi.discount_amount + fi.fine_amount - fi.paid_amount, 2) AS balance,
               s.first_name || ' ' || s.last_name AS student_name
        FROM fee_invoices fi
        JOIN students s ON s.id = fi.student_id
        WHERE fi.organization_id = ? AND fi.status IN ('unpaid', 'partial', 'overdue')
          AND (fi.total_amount - fi.discount_amount + fi.fine_amount - fi.paid_amount) > 0
      `;
      const params: unknown[] = [req.tenantId];
      if (data.invoiceIds && data.invoiceIds.length > 0) {
        sql += ` AND fi.id IN (${data.invoiceIds.map(() => '?').join(',')})`;
        params.push(...data.invoiceIds);
      }
      sql += ' ORDER BY fi.due_date ASC LIMIT 500';

      const targets = db.prepare(sql).all(...params) as Array<{
        id: string;
        invoice_no: string;
        due_date: string;
        balance: number;
        student_name: string;
      }>;

      const ins = db.prepare(`
        INSERT INTO notifications (id, organization_id, user_id, channel, category, title, message, reference_type, reference_id)
        VALUES (?, ?, NULL, ?, 'fee_reminder', ?, ?, 'fee_invoice', ?)
      `);

      for (const t of targets) {
        ins.run(
          uuidv4(),
          req.tenantId,
          channel,
          `Fee Reminder: ${t.student_name} (${t.invoice_no})`,
          `Pending balance of ${t.balance} is due by ${t.due_date}.`,
          t.id,
        );
      }
      return targets.length;
    });

    res.status(201).json({ remindersLogged: sentCount, channel });
  }),
);

communicationsRouter.get(
  '/notifications',
  asyncHandler((req, res) => {
    const allowFees = canSeeFeeReminders(req.user);
    const feeFilter = allowFees ? '' : " AND n.category != 'fee_reminder'";
    const items = getDb()
      .prepare(
        `SELECT n.id, n.organization_id, n.user_id, n.channel, n.category, n.title, n.message,
                n.reference_type, n.reference_id, n.created_at,
                CASE
                  WHEN n.user_id IS NOT NULL THEN n.is_read
                  WHEN nr.user_id IS NOT NULL THEN 1
                  ELSE 0
                END AS is_read
         FROM notifications n
         LEFT JOIN notification_reads nr
           ON nr.notification_id = n.id AND nr.user_id = ?
         WHERE n.organization_id = ?
           AND (n.user_id IS NULL OR n.user_id = ?)
           ${feeFilter}
         ORDER BY n.created_at DESC
         LIMIT 50`,
      )
      .all(req.user!.id, req.tenantId, req.user!.id);
    res.json({ items });
  }),
);

communicationsRouter.patch(
  '/notifications/:id/read',
  asyncHandler((req, res) => {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT id, user_id, category
         FROM notifications
         WHERE id = ? AND organization_id = ? AND (user_id IS NULL OR user_id = ?)`,
      )
      .get(req.params.id, req.tenantId, req.user!.id) as
      | { id: string; user_id: string | null; category: string }
      | undefined;

    if (!row || (row.category === 'fee_reminder' && !canSeeFeeReminders(req.user))) {
      throw new NotFoundError('Notification not found');
    }

    if (row.user_id) {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(row.id);
    } else {
      // Broadcast notifications track read state per user rather than globally mutating the shared row.
      db.prepare('INSERT OR IGNORE INTO notification_reads (notification_id, user_id) VALUES (?, ?)').run(
        row.id,
        req.user!.id,
      );
    }
    res.json({ read: true });
  }),
);
