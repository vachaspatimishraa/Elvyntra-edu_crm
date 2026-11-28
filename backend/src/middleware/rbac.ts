import type { NextFunction, Request, Response } from 'express';
import { isAdminRole, userHasPermission } from '../config/permissions.js';
import type { UserRole } from '../types/express.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';

export function requireRoles(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      return next(new UnauthorizedError());
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new ForbiddenError(
          `Role '${req.user.role}' is not authorized. Required: ${allowedRoles.join(', ')}`,
        ),
      );
    }
    next();
  };
}

/**
 * Authorizes a request if the user is an Admin (super_admin / org_admin)
 * OR holds at least one of the specified fine-grained permissions (and its owning module).
 */
export function requirePermission(...anyOfPermissions: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      return next(new UnauthorizedError());
    }
    if (isAdminRole(req.user.role)) {
      return next();
    }
    const allowed = anyOfPermissions.some((perm) => userHasPermission(req.user!, perm));
    if (!allowed) {
      return next(
        new ForbiddenError(
          `Missing required permission (${anyOfPermissions.join(' or ')})`,
        ),
      );
    }
    next();
  };
}
