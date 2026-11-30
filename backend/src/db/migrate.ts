import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type Database from 'better-sqlite3';
import { closeDb, getDb } from './connection.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function runMigrations(db: Database.Database = getDb()): void {
  const localSchema = path.join(__dirname, 'schema.sql');
  const srcSchema = path.resolve(__dirname, '../../src/db/schema.sql');
  const schemaPath = fs.existsSync(localSchema) ? localSchema : srcSchema;
  const sql = fs.readFileSync(schemaPath, 'utf8');
  db.exec(sql);

  // Additive migration for existing databases created before modules_json / permissions_json
  const cols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string; sql?: string }>;
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('modules_json')) {
    db.exec("ALTER TABLE users ADD COLUMN modules_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!colNames.has('permissions_json')) {
    db.exec("ALTER TABLE users ADD COLUMN permissions_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!colNames.has('token_version')) {
    db.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1');
  }

  // Additive migration for students academic_year / semester
  const studentCols = db.prepare('PRAGMA table_info(students)').all() as Array<{ name: string }>;
  const studentColNames = new Set(studentCols.map((c) => c.name));
  if (!studentColNames.has('academic_year')) {
    db.exec('ALTER TABLE students ADD COLUMN academic_year TEXT');
  }
  if (!studentColNames.has('semester')) {
    db.exec('ALTER TABLE students ADD COLUMN semester TEXT');
  }

  // Additive migration for admission_inquiries full student details
  const inqCols = db.prepare('PRAGMA table_info(admission_inquiries)').all() as Array<{ name: string }>;
  const inqColNames = new Set(inqCols.map((c) => c.name));
  const inqAdditions: Array<[string, string]> = [
    ['target_cohort_id', 'TEXT REFERENCES academic_cohorts(id) ON DELETE SET NULL'],
    ['academic_year', 'TEXT'],
    ['semester', 'TEXT'],
    ['dob', 'TEXT'],
    ['gender', 'TEXT'],
    ['blood_group', 'TEXT'],
    ['gov_id_number', 'TEXT'],
    ['guardian_relation', 'TEXT'],
    ['guardian_phone', 'TEXT'],
    ['guardian_email', 'TEXT'],
    ['address', 'TEXT'],
    ['city', 'TEXT'],
    ['state', 'TEXT'],
    ['postal_code', 'TEXT'],
    ['previous_institution', 'TEXT'],
    ['previous_score', 'TEXT'],
  ];
  for (const [col, def] of inqAdditions) {
    if (!inqColNames.has(col)) {
      db.exec(`ALTER TABLE admission_inquiries ADD COLUMN ${col} ${def}`);
    }
  }

  // Additive migration for employee_attendance backdated/advance tracking
  const empAttCols = db.prepare('PRAGMA table_info(employee_attendance)').all() as Array<{ name: string }>;
  const empAttColNames = new Set(empAttCols.map((c) => c.name));
  if (!empAttColNames.has('adjustment_type')) {
    db.exec("ALTER TABLE employee_attendance ADD COLUMN adjustment_type TEXT NOT NULL DEFAULT 'regular'");
  }
  if (!empAttColNames.has('adjustment_reason')) {
    db.exec('ALTER TABLE employee_attendance ADD COLUMN adjustment_reason TEXT');
  }

  // Upgrade users table CHECK constraint if it lacked 'admissions_counselor' / 'staff'
  const tableRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")
    .get() as { sql: string } | undefined;
  if (tableRow && !tableRow.sql.includes("'staff'")) {
    db.pragma('foreign_keys = OFF');
    db.exec(`
      CREATE TABLE users_new (
        id TEXT PRIMARY KEY,
        organization_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        full_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('super_admin', 'org_admin', 'accountant', 'hr_manager', 'teacher', 'admissions_counselor', 'staff')),
        modules_json TEXT NOT NULL DEFAULT '[]',
        permissions_json TEXT NOT NULL DEFAULT '[]',
        phone TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        token_version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO users_new (id, organization_id, branch_id, email, password_hash, full_name, role, modules_json, permissions_json, phone, is_active, token_version, created_at)
      SELECT id, organization_id, branch_id, email, password_hash, full_name, role, modules_json, permissions_json, phone, is_active, COALESCE(token_version, 1), created_at FROM users;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;
    `);
    db.pragma('foreign_keys = ON');
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  runMigrations();
  console.log('Database migrations applied successfully.');
  closeDb();
}
