import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { AppError } from '../utils/errors.js';

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        details: err.details,
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: err.errors.map((e) => `${e.path.join('.') || 'field'}: ${e.message}`).join('; '),
        details: err.errors,
      },
    });
    return;
  }

  if (err instanceof multer.MulterError) {
    res.status(400).json({
      error: {
        code: 'UPLOAD_ERROR',
        message: err.message,
      },
    });
    return;
  }

  if (err && typeof err === 'object' && 'code' in err) {
    const sqliteCode = String((err as { code?: unknown }).code || '');
    if (sqliteCode === 'SQLITE_CONSTRAINT_UNIQUE') {
      res.status(409).json({
        error: {
          code: 'DUPLICATE_ENTRY',
          message: 'A record with this unique identifier already exists',
        },
      });
      return;
    }
    if (sqliteCode === 'SQLITE_CONSTRAINT_FOREIGNKEY' || sqliteCode === 'SQLITE_CONSTRAINT_CHECK') {
      res.status(400).json({
        error: {
          code: 'CONSTRAINT_VIOLATION',
          message: 'Invalid reference or field constraint value',
        },
      });
      return;
    }
  }

  console.error('Unhandled API error:', err);
  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred',
    },
  });
}
