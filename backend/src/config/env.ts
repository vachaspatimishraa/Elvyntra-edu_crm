import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendRoot = path.resolve(__dirname, '..', '..');

const DEV_JWT_FALLBACK = 'elvyntra-dev-secret-change-in-production';

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  port: Number(process.env.PORT || 4000),
  jwtSecret: process.env.JWT_SECRET || DEV_JWT_FALLBACK,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
  dbPath: path.resolve(backendRoot, process.env.DB_PATH || './storage/edu_crm.db'),
  uploadDir: path.resolve(backendRoot, process.env.UPLOAD_DIR || './storage/uploads'),
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 10),
  corsOrigin: process.env.CORS_ORIGIN || '*',
  trustProxy: process.env.TRUST_PROXY === 'true' || process.env.TRUST_PROXY === '1',
};

export function assertProductionConfig(): void {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) return;
  const secret = process.env.JWT_SECRET || env.jwtSecret;
  if (!process.env.JWT_SECRET || secret === DEV_JWT_FALLBACK || secret.length < 32) {
    throw new Error('SECURITY: JWT_SECRET must be set to a cryptographically strong string (>= 32 chars) in production.');
  }
  const corsOrigin = process.env.CORS_ORIGIN ?? env.corsOrigin;
  if (!corsOrigin || corsOrigin === '*') {
    throw new Error('SECURITY: CORS_ORIGIN must be set to explicit allowed origin(s) (not "*") in production.');
  }
}
