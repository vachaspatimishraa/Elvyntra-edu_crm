import { createApp } from './app.js';
import { env } from './config/env.js';
import { getPlatformBrand } from './config/platform.js';
import { runMigrations } from './db/migrate.js';
import { seedDatabase } from './db/seed.js';

runMigrations();
seedDatabase();

const app = createApp();
const brand = getPlatformBrand();

app.listen(env.port, '0.0.0.0', () => {
  console.log(`${brand.appName} API listening on http://localhost:${env.port}`);
});
