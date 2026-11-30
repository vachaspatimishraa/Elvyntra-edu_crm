import { createApp } from './app.js';
import { assertProductionConfig, env } from './config/env.js';
import { getPlatformBrand } from './config/platform.js';
import { closeDb } from './db/connection.js';
import { runMigrations } from './db/migrate.js';
import { ensureDefaultAdminAccount, seedDatabase } from './db/seed.js';

assertProductionConfig();
runMigrations();
if (process.env.SEED_DEMO_DATA === 'true') {
  seedDatabase();
} else {
  ensureDefaultAdminAccount();
}

const app = createApp();
const brand = getPlatformBrand();

const server = app.listen(env.port, '0.0.0.0', () => {
  console.log(`${brand.appName} API listening on http://localhost:${env.port}`);
});

function shutdown(signal: string) {
  console.log(`${signal} received, shutting down gracefully...`);
  server.close(() => {
    closeDb();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
