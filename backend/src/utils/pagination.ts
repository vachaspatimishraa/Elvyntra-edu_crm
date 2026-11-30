export interface PaginationMeta {
  page: number;
  limit: number;
  offset: number;
}

/**
 * Parses ?page=&limit= query parameters with safe upper bounds for scalable list APIs.
 */
export function parsePagination(
  query: Record<string, unknown>,
  defaultLimit = 100,
  maxLimit = 500,
): PaginationMeta {
  const rawPage = Number(query.page);
  const rawLimit = Number(query.limit);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(maxLimit, Math.floor(rawLimit)) : defaultLimit;
  return { page, limit, offset: (page - 1) * limit };
}

export function buildPaginatedResponse<T>(items: T[], total: number, meta: PaginationMeta) {
  return {
    items,
    total,
    page: meta.page,
    limit: meta.limit,
    totalPages: Math.max(1, Math.ceil(total / meta.limit)),
  };
}
