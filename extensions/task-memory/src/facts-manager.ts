import type { DatabaseSync } from "node:sqlite";
import { ftsSearch } from "./fts-search";
import type { Fact, FactInput, FactInputWithWorkspace, FactType } from "./types";

function rowToFact(row: any): Fact {
  return {
    id: row.id,
    factType: row.fact_type as FactType,
    subject: row.subject,
    predicate: row.predicate,
    value: row.value,
    context: row.context ?? undefined,
    projectId: row.project_id ?? undefined,
    sessionId: row.session_id ?? undefined,
    confidence: row.confidence,
    pinned: row.pinned === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function upsertFact(db: DatabaseSync, input: FactInputWithWorkspace): Fact {
  db.prepare(`
    INSERT INTO facts (fact_type, subject, predicate, value, context, project_id, session_id, confidence, pinned, workspace)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(subject, predicate) DO UPDATE SET
      fact_type = excluded.fact_type,
      value = excluded.value,
      context = excluded.context,
      project_id = COALESCE(excluded.project_id, facts.project_id),
      session_id = COALESCE(excluded.session_id, facts.session_id),
      confidence = excluded.confidence,
      pinned = MAX(facts.pinned, excluded.pinned),
      workspace = COALESCE(excluded.workspace, facts.workspace),
      updated_at = datetime('now')
  `).run(
    input.factType,
    input.subject,
    input.predicate,
    input.value,
    input.context ?? null,
    input.projectId ?? null,
    input.sessionId ?? null,
    input.confidence ?? 0.8,
    input.pinned ? 1 : 0,
    input.workspace ?? null,
  );

  return getFact(db, input.subject, input.predicate)!;
}

export function getFact(db: DatabaseSync, subject: string, predicate: string): Fact | null {
  const row = db
    .prepare("SELECT * FROM facts WHERE subject = ? AND predicate = ?")
    .get(subject, predicate);
  return row ? rowToFact(row) : null;
}

export function getFactsByType(db: DatabaseSync, factType: FactType, limit = 50): Fact[] {
  const rows = db
    .prepare("SELECT * FROM facts WHERE fact_type = ? ORDER BY updated_at DESC LIMIT ?")
    .all(factType, limit) as any[];
  return rows.map(rowToFact);
}

export function searchFacts(db: DatabaseSync, query: string, limit = 10): Fact[] {
  return ftsSearch(db, {
    table: "facts",
    ftsTable: "facts_fts",
    likeColumns: ["subject", "predicate", "value", "context"],
    mapRow: rowToFact,
    query,
    limit,
  });
}
