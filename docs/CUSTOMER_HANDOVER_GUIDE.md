# Customer Production Handover & Operations Guide

## 1. Pre-Go-Live Security & Environment Checklist

Before handing over credentials to a customer institution, verify every item below:

- [ ] **Strong Secrets:** `backend/.env` has `NODE_ENV=production` and a random `JWT_SECRET` (>= 32 characters, e.g. `openssl rand -hex 32`).
- [ ] **HTTPS / TLS Proxy:** Terminate HTTPS via [`deploy/nginx.conf.example`](../deploy/nginx.conf.example) (Let's Encrypt / managed TLS) and set `TRUST_PROXY=true`.
- [ ] **Strict CORS:** Set `CORS_ORIGIN=https://crm.yourdomain.com` (never `*`) in `backend/.env`.
- [ ] **Same-Origin Web Build:** Build Web with `--dart-define=API_URL=/api/v1` when served behind Nginx/Docker on the same domain, or point Desktop/Mobile builds to `https://crm.yourdomain.com/api/v1`.
- [ ] **Android Release Signing:** Copy [`frontend/android/key.properties.example`](../frontend/android/key.properties.example) to `frontend/android/key.properties`, point to your release `.jks` keystore, and verify with `-PREQUIRE_RELEASE_SIGNING=true`. Release APKs disallow plain HTTP traffic unless `-PALLOW_CLEARTEXT_HTTP=true` is explicitly passed.
- [ ] **Clean Database:** Confirm `backend/storage/edu_crm.db` contains no test organizations or sample users before handover.
- [ ] **Password Rotation:** Log in as the provisioned super admin (`elvyntra@gmail.com` or your `INITIAL_ADMIN_EMAIL`) and immediately change the initial password using **Top-Right Avatar → Reset Password**.

---

## 2. Deployment Options

### Option A — Docker Compose (API + Web)
```bash
# 1. Prepare backend/.env from backend/.env.example
# 2. Build Flutter Web with same-origin /api/v1
cd frontend && flutter build web --release --dart-define=API_URL=/api/v1 && cd ..

# 3. Start backend + Nginx web proxy
docker compose up -d --build
curl -fsS http://127.0.0.1:8080/api/v1/health
```
Place a TLS reverse proxy (Nginx/Caddy/Cloudflare) in front of port `8080` so all customer traffic uses HTTPS.

### Option B — Ubuntu / Linux Server (systemd + Nginx)
1. Copy repository to `/opt/elvyntra-educrm`.
2. Build backend (`cd /opt/elvyntra-educrm/backend && npm ci && npm run build`) and frontend Web (`flutter build web --release --dart-define=API_URL=/api/v1`).
3. Copy `frontend/build/web/*` to `/var/www/elvyntra-educrm/`.
4. Configure `/etc/nginx/sites-available/elvyntra-educrm` using [`deploy/nginx.conf.example`](../deploy/nginx.conf.example).
5. Install [`deploy/elvyntra-educrm.service`](../deploy/elvyntra-educrm.service) to `/etc/systemd/system/`, ensure `www-data` owns `/opt/elvyntra-educrm/backend/storage`, and enable:
   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now elvyntra-educrm
   ```

---

## 3. Customer Onboarding Walkthrough (Day 1)

1. **Super Admin Login & Password Reset:**
   - Open `https://crm.yourdomain.com` and sign in with the provisioned super-admin credentials.
   - Click the top-right **User Avatar** → **Reset Password** to set a confidential production password.
2. **Create First Institution (`Org & Branding`):**
   - Click **Create Organization** / **New School or College**.
   - Enter institution name, short code, white-label CRM title, and Institution Type (`school`, `college`, or `both`).
   - Upload the institution logo, set receipt footer text, primary color, and verify/create branches and active academic session.
3. **Create Staff Accounts (`Users & Access`):**
   - Create an **Org Admin** account for the school/college principal or administrator (`Users & Access → Create User`).
   - Add role accounts (**Accountant**, **HR Manager**, **Teacher / Faculty**, or custom-permission staff) and verify module access.
4. **Configure Academics, Fees & Leave Types:**
   - Add Programs/Classes, Cohorts/Sections, Subjects, Fee Heads/Structures, and Leave Types / Salary Structures.

---

## 4. Automated Backup & Recovery

### Take an Online Backup (Safe While Running)
```bash
./scripts/backup-db.sh
```
This captures a SQLite WAL-safe snapshot via `better-sqlite3` `.backup()`, runs `PRAGMA integrity_check`, archives uploaded documents alongside the database, writes a `.sha256` checksum under `backups/`, and prunes archives older than `KEEP_DAYS` (default `14`).

Example daily cron (`02:00 UTC`):
```cron
0 2 * * * /opt/elvyntra-educrm/scripts/backup-db.sh >> /var/log/educrm-backup.log 2>&1
```

### Restore from Backup
```bash
sudo systemctl stop elvyntra-educrm   # or docker compose stop api
./scripts/restore-db.sh backups/educrm-backup-YYYYMMDDTHHMMSSZ.tar.gz --yes
sudo systemctl start elvyntra-educrm  # or docker compose start api
```
