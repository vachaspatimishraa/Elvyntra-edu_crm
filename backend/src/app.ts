import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import { getPlatformBrand } from './config/platform.js';
import { errorHandler } from './middleware/errorHandler.js';
import { academicsRouter } from './routes/academics.routes.js';
import { admissionsRouter } from './routes/admissions.routes.js';
import { attendanceRouter } from './routes/attendance.routes.js';
import { authRouter } from './routes/auth.routes.js';
import { brandingRouter } from './routes/branding.routes.js';
import { communicationsRouter } from './routes/communications.routes.js';
import { dashboardRouter } from './routes/dashboard.routes.js';
import { documentsRouter } from './routes/documents.routes.js';
import { employeesRouter } from './routes/employees.routes.js';
import { examsRouter } from './routes/exams.routes.js';
import { feesRouter } from './routes/fees.routes.js';
import { hrRouter } from './routes/hr.routes.js';
import { organizationsRouter } from './routes/organizations.routes.js';
import { studentsRouter } from './routes/students.routes.js';

export function createApp() {
  const app = express();

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cors({ origin: env.corsOrigin === '*' ? true : env.corsOrigin.split(',') }));
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));
  if (process.env.NODE_ENV !== 'test') {
    app.use(morgan('dev'));
  }

  app.get('/api/v1/health', (_req, res) => {
    const brand = getPlatformBrand();
    res.json({
      status: 'ok',
      appName: brand.appName,
      vendor: brand.companyName,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/v1/branding', brandingRouter);
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/organizations', organizationsRouter);
  app.use('/api/v1/academics', academicsRouter);
  app.use('/api/v1/admissions', admissionsRouter);
  app.use('/api/v1/students', studentsRouter);
  app.use('/api/v1/documents', documentsRouter);
  app.use('/api/v1/fees', feesRouter);
  app.use('/api/v1/employees', employeesRouter);
  app.use('/api/v1/attendance', attendanceRouter);
  app.use('/api/v1/hr', hrRouter);
  app.use('/api/v1/exams', examsRouter);
  app.use('/api/v1/communications', communicationsRouter);
  app.use('/api/v1/dashboard', dashboardRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found' } });
  });

  app.use(errorHandler);
  return app;
}
