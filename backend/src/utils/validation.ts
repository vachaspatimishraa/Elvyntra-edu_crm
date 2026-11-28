import type Database from 'better-sqlite3';

export function nextSequenceNo(
  db: Database.Database,
  table: 'fee_invoices' | 'fee_payments' | 'students' | 'admission_inquiries' | 'certificates' | 'employees',
  column: string,
  organizationId: string,
  prefix: string,
): string {
  const rows = db
    .prepare(`SELECT ${column} AS code FROM ${table} WHERE organization_id = ?`)
    .all(organizationId) as Array<{ code: string }>;
  const year = new Date().getFullYear();
  let maxSeq = 0;
  for (const r of rows) {
    const match = String(r.code || '').match(/(\d+)$/);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (!Number.isNaN(n) && n > maxSeq) {
        maxSeq = n;
      }
    }
  }
  return `${prefix}-${year}-${String(maxSeq + 1).padStart(4, '0')}`;
}

export function roundMoney(val: number): number {
  return Math.round(val * 100) / 100;
}
