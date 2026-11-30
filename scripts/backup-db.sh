#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB_PATH="${DB_PATH:-$ROOT_DIR/backend/storage/edu_crm.db}"
UPLOAD_DIR="${UPLOAD_DIR:-$ROOT_DIR/backend/storage/uploads}"
BACKUP_DIR="${BACKUP_DIR:-$ROOT_DIR/backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
STAGE_DIR="$(mktemp -d)"

cleanup() {
  rm -rf "$STAGE_DIR"
}
trap cleanup EXIT

if [[ ! -f "$DB_PATH" ]]; then
  echo "ERROR: SQLite database not found at $DB_PATH" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"

# Perform an online, WAL-safe consistent snapshot via better-sqlite3's backup API.
NODE_PATH="$ROOT_DIR/backend/node_modules" node -e '
const Database = require("better-sqlite3");
const [srcPath, destPath] = process.argv.slice(1);
(async () => {
  const db = new Database(srcPath, { readonly: true, fileMustExist: true });
  try {
    await db.backup(destPath);
    const check = new Database(destPath, { readonly: true });
    const row = check.prepare("PRAGMA integrity_check").get();
    check.close();
    if (row.integrity_check !== "ok") {
      throw new Error("Backup integrity check failed: " + JSON.stringify(row));
    }
  } finally {
    db.close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
' "$DB_PATH" "$STAGE_DIR/edu_crm.db"

if [[ -d "$UPLOAD_DIR" ]]; then
  mkdir -p "$STAGE_DIR/uploads"
  cp -a "$UPLOAD_DIR/." "$STAGE_DIR/uploads/" 2>/dev/null || true
fi

ARCHIVE_PATH="$BACKUP_DIR/educrm-backup-$TIMESTAMP.tar.gz"
tar -C "$STAGE_DIR" -czf "$ARCHIVE_PATH" .
(
  cd "$BACKUP_DIR"
  sha256sum "$(basename "$ARCHIVE_PATH")" > "$(basename "$ARCHIVE_PATH").sha256"
)

if [[ "$KEEP_DAYS" =~ ^[0-9]+$ ]] && [[ "$KEEP_DAYS" -gt 0 ]]; then
  find "$BACKUP_DIR" -maxdepth 1 -type f \( -name "educrm-backup-*.tar.gz" -o -name "educrm-backup-*.tar.gz.sha256" \) -mtime +"$KEEP_DAYS" -delete
fi

echo "Backup created: $ARCHIVE_PATH"
