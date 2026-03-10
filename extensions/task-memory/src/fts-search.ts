import type { DatabaseSync } from "node:sqlite";

/**
 * Generic FTS5 trigram search with LIKE fallback for <3 char queries.
 * Shared by facts-manager, progress-extraction, and wisdom-distillation.
 */
export function ftsSearch<T>(
  db: DatabaseSync,
  params: {
    /** Main table name, e.g. "facts" */
    table: string;
    /** FTS virtual table name, e.g. "facts_fts" */
    ftsTable: string;
    /** Columns to LIKE-search for short queries */
    likeColumns: string[];
    /** Row mapper function */
    mapRow: (row: any) => T;
    query: string;
    limit: number;
  },
): T[] {
  const { table, ftsTable, likeColumns, mapRow, query, limit } = params;

  if (query.length < 3) {
    const pattern = `%${query}%`;
    const where = likeColumns.map((c) => `${c} LIKE ?`).join(" OR ");
    const values = likeColumns.map(() => pattern);
    const rows = db
      .prepare(`SELECT * FROM ${table} WHERE ${where} LIMIT ?`)
      .all(...values, limit) as any[];
    return rows.map(mapRow);
  }

  const rows = db
    .prepare(
      `SELECT t.* FROM ${table} t
       JOIN ${ftsTable} fts ON t.id = fts.rowid
       WHERE ${ftsTable} MATCH ?
       ORDER BY rank
       LIMIT ?`,
    )
    .all(query, limit) as any[];
  return rows.map(mapRow);
}
