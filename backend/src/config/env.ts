import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendRoot = path.resolve(__dirname, '..', '..');

export const env = {
  port: Number(process.env.PORT || 4000),
  jwtSecret: process.env.JWT_SECRET || 'elvyntra-dev-secret-change-in-production',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
  dbPath: path.resolve(backendRoot, process.env.DB_PATH || './storage/edu_crm.db'),
  uploadDir: path.resolve(backendRoot, process.env.UPLOAD_DIR || './storage/uploads'),
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 10),
  corsOrigin: process.env.CORS_ORIGIN || '*',
};
