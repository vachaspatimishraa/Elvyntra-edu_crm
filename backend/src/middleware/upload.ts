import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.doc', '.docx']);
const ALLOWED_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/octet-stream', // fallback used by some Flutter/mobile clients when ext matches
]);

export function sanitizeSegment(input: string): string {
  const cleaned = input.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.+/g, '.');
  return cleaned === '.' || cleaned === '..' || !cleaned ? 'misc' : cleaned;
}

const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const orgId = sanitizeSegment(req.tenantId || 'shared');
    // Stage into a deterministic incoming folder so multipart field ordering does not alter storage layout.
    const dir = path.join(env.uploadDir, orgId, 'incoming');
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeBase = sanitizeSegment(path.basename(file.originalname, ext)).slice(0, 60);
    cb(null, `${uuidv4()}_${safeBase}${ext}`);
  },
});

export const uploadDocumentMiddleware = multer({
  storage,
  limits: {
    fileSize: env.maxUploadMb * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIMES.has(file.mimetype)) {
      return cb(
        new AppError(
          `Unsupported file type (${ext || file.mimetype}). Allowed: PDF, PNG, JPG, WEBP, DOC, DOCX`,
          400,
          'INVALID_FILE_TYPE',
        ),
      );
    }
    cb(null, true);
  },
});

const logoStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const orgId = sanitizeSegment(req.tenantId || 'shared');
    const dir = path.join(env.uploadDir, orgId, 'logos');
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.png';
    cb(null, `org_logo_${Date.now()}${ext}`);
  },
});

export const uploadLogoMiddleware = multer({
  storage: logoStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!new Set(['.png', '.jpg', '.jpeg', '.webp']).has(ext)) {
      return cb(new AppError('Logo must be PNG, JPG, or WEBP', 400, 'INVALID_FILE_TYPE'));
    }
    cb(null, true);
  },
});
