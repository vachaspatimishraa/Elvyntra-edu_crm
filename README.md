# Elvyntra EduCRM

White-label, multi-organization **School & College CRM** powered by **Elvyntra**, built with a **Node.js + TypeScript + SQLite** backend and a responsive **Flutter** frontend targeting **Web Browser**, **Android Tablet**, **Linux Desktop**, and **Windows**.

## Quick Rebrand (Single Config + Assets)

To deliver a custom-branded CRM for a paying school or college:

1. Edit [`brand.config.json`](./brand.config.json) (`appName`, `shortName`, `companyName`, `showPoweredBy`, `poweredByText`, `primaryColor`, `accentColor`, `bundleId`, `defaultOrgCode`).
2. Replace images inside [`branding/assets/`](./branding/assets/) (`logo.png`, `app_icon.png`, `login_banner.png`, `favicon.png`).
3. Run the sync command from the project root or `backend/`:
   ```bash
   node scripts/apply-brand.mjs
   ```
This updates Flutter constants (`frontend/lib/core/config/brand_config.g.dart`), Flutter bundled assets (`frontend/assets/branding/`), Web (`index.html`, `manifest.json`, icons), Android (`AndroidManifest.xml`, `build.gradle.kts`, mipmap icons), Linux (`CMakeLists.txt`, app metadata), Windows (`Runner.rc`, `main.cpp`, `CMakeLists.txt`), and backend branding defaults (`backend/src/config/brand.generated.json`).

## Running Locally

### 1. Backend
```bash
cd backend
npm install
npm run migrate
npm run seed
npm run dev
```
API listens on `http://localhost:4000` (`GET /api/v1/health`).

### 2. Frontend (Flutter)
```bash
cd frontend
flutter pub get
flutter run -d linux      # Linux Desktop
flutter run -d web-server # Browser
```
For a connected Android tablet (e.g., Samsung Tab):
```bash
adb reverse tcp:4000 tcp:4000
flutter run -d <device-id>
```

## Demo Credentials (Seeded)
Password for all demo accounts: `Pass@1234`
- **Super Admin (Elvyntra Root)**: `superadmin@elvyntra.com`
- **Springfield Public School (School Mode)**:
  - Org Admin: `admin@springfield.edu`
  - Accountant: `accounts@springfield.edu`
  - HR Manager: `hr@springfield.edu`
  - Teacher: `teacher@springfield.edu`
- **United Institute of Technology / UCER CRM (College Mode)**:
  - Org Admin: `admin@ucer.edu`
  - Accountant: `accounts@ucer.edu`
  - HR Manager: `hr@ucer.edu`
  - Faculty / Teacher: `faculty@ucer.edu`
