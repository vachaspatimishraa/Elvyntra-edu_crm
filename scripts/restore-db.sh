#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <path-to-educrm-backup.tar.gz> [--yes]" >&2
  exit 1
fi

ARCHIVE_PATH="$1"
CONFIRM_FLAG="${2:-}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB_PATH="${DB_PATH:-$ROOT_DIR/backend/storage/edu_crm.db}"
UPLOAD_DIR="${UPLOAD_DIR:-$ROOT_DIR/backend/storage/uploads}"

if [[ ! -f "$ARCHIVE_PATH" ]]; then
  echo "ERROR: Backup archive not found: $ARCHIVE_PATH" >&2
  exit 1
fi

if [[ "$CONFIRM_FLAG" != "--yes" ]]; then
  echo "Refusing to overwrite live storage without --yes. Stop the backend service first, then run:" >&2
  echo "  $0 $ARCHIVE_PATH --yes" >&2
  exit 1
fi

if [[ -f "${ARCHIVE_PATH}.sha256" ]]; then
  (
    cd "$(dirname "$ARCHIVE_PATH")"
    sha256sum -c "$(basename "$ARCHIVE_PATH").sha256"
  )
fi

STAGE_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$STAGE_DIR"
}
trap cleanup EXIT

tar -C "$STAGE_DIR" -xzf "$ARCHIVE_PATH"
if [[ ! -f "$STAGE_DIR/edu_crm.db" ]]; then
  echo "ERROR: Invalid backup archive; edu_crm.db missing." >&2
  exit 1
fi

mkdir -p "$(dirname "$DB_PATH")" "$UPLOAD_DIR"
rm -f "${DB_PATH}-wal" "${DB_PATH}-shm"
cp "$STAGE_DIR/edu_crm.db" "$DB_PATH"

rm -rf "$UPLOAD_DIR"
mkdir -p "$UPLOAD_DIR"
if [[ -d "$STAGE_DIR/uploads" ]]; then
  cp -a "$STAGE_DIR/uploads/." "$UPLOAD_DIR/" 2>/dev/null || true
fi

NODE_PATH="$ROOT_DIR/backend/node_modules" node -e '
const Database = require("better-sqlite3");
const db = new Database(process.argv[1], { readonly: true });
const integrity = db.prepare("PRAGMA integrity_check").get().integrity_check;
const userCount = db.prepare("SELECT COUNT(*) AS cnt FROM users").get().cnt;
db.close();
console.log(JSON.stringify({ integrity, userCount }));
if (integrity !== "ok") process.exit(1);
' "$DB_PATH"

echo "Restore completed into $DB_PATH and $UPLOAD_DIR"
