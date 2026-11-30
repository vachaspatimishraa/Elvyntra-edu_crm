import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { env } from '../config/env.js';
import { NotFoundError } from './errors.js';

/**
 * Returns the next sequential document/record code for an organization using
 * an O(1) persistent counter row instead of scanning all historical rows.
 */
export function nextSequenceNo(
  db: Database.Database,
  table: 'fee_invoices' | 'fee_payments' | 'students' | 'admission_inquiries' | 'certificates' | 'employees',
  column: string,
  organizationId: string,
  prefix: string,
): string {
  const year = new Date().getFullYear();
  const scopeKey = `${table}:${prefix}:${year}`;
  const existingCounter = db
    .prepare('SELECT last_seq FROM sequence_counters WHERE organization_id = ? AND scope_key = ?')
    .get(organizationId, scopeKey) as { last_seq: number } | undefined;

  let maxSeq = existingCounter?.last_seq ?? 0;

  if (!existingCounter) {
    // One-time initialization from existing data so legacy DBs continue sequentially.
    const pattern = `${prefix}-${year}-%`;
    const rows = db
      .prepare(`SELECT ${column} AS code FROM ${table} WHERE organization_id = ? AND ${column} LIKE ?`)
      .all(organizationId, pattern) as Array<{ code: string }>;
    for (const r of rows) {
      const match = String(r.code || '').match(/(\d+)$/);
      if (match) {
        const n = Number.parseInt(match[1], 10);
        if (!Number.isNaN(n) && n > maxSeq) {
          maxSeq = n;
        }
      }
    }
    // Also inspect non-year-prefixed legacy codes when no year-matched rows were found.
    if (maxSeq === 0) {
      const allLatest = db
        .prepare(`SELECT ${column} AS code FROM ${table} WHERE organization_id = ?`)
        .all(organizationId) as Array<{ code: string }>;
      for (const r of allLatest) {
        const match = String(r.code || '').match(/(\d+)$/);
        if (match) {
          const n = Number.parseInt(match[1], 10);
          if (!Number.isNaN(n) && n > maxSeq) {
            maxSeq = n;
          }
        }
      }
    }
  }

  let candidateSeq = maxSeq + 1;
  let candidateCode = `${prefix}-${year}-${String(candidateSeq).padStart(4, '0')}`;
  // Guard against collisions if a user previously supplied a custom code matching the sequence format.
  while (
    db
      .prepare(`SELECT 1 FROM ${table} WHERE organization_id = ? AND ${column} = ?`)
      .get(organizationId, candidateCode)
  ) {
    candidateSeq += 1;
    candidateCode = `${prefix}-${year}-${String(candidateSeq).padStart(4, '0')}`;
  }

  db.prepare(
    `INSERT INTO sequence_counters (organization_id, scope_key, last_seq)
     VALUES (?, ?, ?)
     ON CONFLICT (organization_id, scope_key) DO UPDATE SET last_seq = excluded.last_seq`,
  ).run(organizationId, scopeKey, candidateSeq);

  return candidateCode;
}

export function roundMoney(val: number): number {
  return Math.round(val * 100) / 100;
}

export type TenantScopedTable =
  | 'branches'
  | 'academic_sessions'
  | 'academic_programs'
  | 'academic_cohorts'
  | 'subjects'
  | 'employees'
  | 'students'
  | 'fee_heads'
  | 'fee_structures'
  | 'leave_types'
  | 'users';

export function assertOrgScoped(
  db: Database.Database,
  table: TenantScopedTable,
  id: string | null | undefined,
  organizationId: string,
  label: string,
): void {
  if (!id) return;
  const row = db.prepare(`SELECT id FROM ${table} WHERE id = ? AND organization_id = ?`).get(id, organizationId);
  if (!row) {
    throw new NotFoundError(`${label} not found in this organization`);
  }
}

export function safeResolveUploadPath(storedPath: string | null | undefined): string | null {
  if (!storedPath) return null;
  const uploadRoot = path.resolve(env.uploadDir);
  const resolved = path.resolve(storedPath);
  if (resolved !== uploadRoot && !resolved.startsWith(uploadRoot + path.sep)) {
    return null;
  }
  return resolved;
}

export function unlinkSafe(filePath: string | null | undefined): void {
  const resolved = safeResolveUploadPath(filePath);
  if (resolved && fs.existsSync(resolved)) {
    try {
      fs.unlinkSync(resolved);
    } catch {
      // Best-effort cleanup
    }
  }
}

export function matchesMagicBytes(filePath: string, ext: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
    fs.closeSync(fd);
    if (bytesRead < 4) return false;

    switch (ext.toLowerCase()) {
      case '.pdf':
        return buf.subarray(0, 5).toString('ascii') === '%PDF-';
      case '.png':
        return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
      case '.jpg':
      case '.jpeg':
        return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
      case '.webp':
        return (
          bytesRead >= 12 &&
          buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
          buf.subarray(8, 12).toString('ascii') === 'WEBP'
        );
      case '.doc':
        return buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0;
      case '.docx':
        return buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
      default:
        return false;
    }
  } catch {
    return false;
  }
}
