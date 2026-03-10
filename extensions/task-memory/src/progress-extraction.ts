import type { DatabaseSync } from "node:sqlite";
import { ftsSearch } from "./fts-search";
import type { ProjectProgress, ProjectProgressInput } from "./types";

function rowToProgress(row: any): ProjectProgress {
  return {
    id: row.id,
    projectId: row.project_id,
    sessionId: row.session_id,
    workDone: row.work_done,
    discovery: row.discovery ?? undefined,
    blockers: row.blockers ?? undefined,
    nextActions: row.next_actions,
    significance: row.significance,
    keyData: row.key_data ? JSON.parse(row.key_data) : undefined,
    artifacts: row.artifacts ? JSON.parse(row.artifacts) : undefined,
    distilled: row.distilled === 1,
    createdAt: row.created_at,
  };
}

/**
 * Write a progress record and auto-generate next_steps as a side effect.
 */
export function writeProgress(db: DatabaseSync, input: ProjectProgressInput): ProjectProgress {
  const result = db
    .prepare(`
    INSERT INTO project_progress (project_id, session_id, work_done, discovery, blockers, next_actions, significance, key_data, artifacts)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
    .run(
      input.projectId,
      input.sessionId,
      input.workDone,
      input.discovery ?? null,
      input.blockers ?? null,
      input.nextActions,
      input.significance ?? 0.5,
      input.keyData ? JSON.stringify(input.keyData) : null,
      input.artifacts ? JSON.stringify(input.artifacts) : null,
    );

  const progressId = Number(result.lastInsertRowid);

  // Side effect: parse next_actions into next_steps table
  if (input.nextActions) {
    const steps = splitNextActions(input.nextActions);
    const insert = db.prepare(`
      INSERT INTO next_steps (project_id, description, priority, source_session_id)
      VALUES (?, ?, 'medium', ?)
    `);
    for (const step of steps) {
      insert.run(input.projectId, step, input.sessionId);
    }
  }

  return getProgressById(db, progressId)!;
}

export function getProgressById(db: DatabaseSync, id: number): ProjectProgress | null {
  const row = db.prepare("SELECT * FROM project_progress WHERE id = ?").get(id);
  return row ? rowToProgress(row) : null;
}

export function getRecentProgress(
  db: DatabaseSync,
  projectId: string,
  options?: { limit?: number; onlyUndistilled?: boolean },
): ProjectProgress[] {
  const limit = options?.limit ?? 20;
  const whereClause = options?.onlyUndistilled
    ? "WHERE project_id = ? AND distilled = 0"
    : "WHERE project_id = ?";

  const rows = db
    .prepare(`SELECT * FROM project_progress ${whereClause} ORDER BY id DESC LIMIT ?`)
    .all(projectId, limit) as any[];
  return rows.map(rowToProgress);
}

export function markDistilled(db: DatabaseSync, progressIds: number[]): void {
  const placeholders = progressIds.map(() => "?").join(",");
  db.prepare(`UPDATE project_progress SET distilled = 1 WHERE id IN (${placeholders})`).run(
    ...progressIds,
  );
}

export function searchProgress(db: DatabaseSync, query: string, limit = 10): ProjectProgress[] {
  return ftsSearch(db, {
    table: "project_progress",
    ftsTable: "project_progress_fts",
    likeColumns: ["work_done", "discovery", "blockers", "next_actions"],
    mapRow: rowToProgress,
    query,
    limit,
  });
}

/**
 * Split next_actions text into individual action items.
 * Handles: numbered lists, bullet lists, semicolons, newlines.
 */
function splitNextActions(text: string): string[] {
  // Try splitting by common separators
  let items: string[];

  if (/^\s*[\d]+[.)]\s/m.test(text)) {
    // Numbered list: "1. xxx 2. xxx"
    items = text.split(/\d+[.)]\s+/).filter(Boolean);
  } else if (/^\s*[-*•]\s/m.test(text)) {
    // Bullet list
    items = text.split(/[-*•]\s+/).filter(Boolean);
  } else if (text.includes("；") || text.includes(";")) {
    // Semicolons (Chinese or English)
    items = text.split(/[;；]+/).filter(Boolean);
  } else if (text.includes("\n")) {
    items = text.split("\n").filter(Boolean);
  } else {
    // Single item
    items = [text];
  }

  return items.map((s) => s.trim()).filter((s) => s.length > 0);
}
