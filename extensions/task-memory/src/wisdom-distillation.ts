import type { DatabaseSync } from "node:sqlite";
import { ftsSearch } from "./fts-search";
import type { OllamaConfig } from "./ollama";
import { ollamaGenerateJSON } from "./ollama";
import { getRecentProgress, markDistilled } from "./progress-extraction";
import { getActiveProjects } from "./project-identification";
import type { ProjectWisdom, RawWisdomExtraction } from "./types";

// ── Types ───────────────────────────────────────────────────

interface WisdomDistillResult {
  created: number;
  updated: number;
  progressIdsDistilled: number[];
}

// ── Row mapper ──────────────────────────────────────────────

function rowToWisdom(row: any): ProjectWisdom {
  return {
    id: row.id,
    projectId: row.project_id ?? undefined,
    wisdomType: row.wisdom_type,
    title: row.title,
    description: row.description,
    confidence: row.confidence,
    occurrenceCount: row.occurrence_count,
    sourceProgressIds: row.source_progress_ids ? JSON.parse(row.source_progress_ids) : undefined,
    injectionCount: row.injection_count,
    lastInjectedAt: row.last_injected_at ?? undefined,
    status: row.status,
    createdAt: row.created_at,
    lastConfirmedAt: row.last_confirmed_at,
  };
}

// ── CRUD ────────────────────────────────────────────────────

export function getWisdomByProject(
  db: DatabaseSync,
  projectId: string,
  options?: { onlyActive?: boolean; limit?: number },
): ProjectWisdom[] {
  const limit = options?.limit ?? 50;
  const where = options?.onlyActive
    ? "WHERE project_id = ? AND status = 'active'"
    : "WHERE project_id = ?";
  const rows = db
    .prepare(`SELECT * FROM project_wisdom ${where} ORDER BY confidence DESC LIMIT ?`)
    .all(projectId, limit) as any[];
  return rows.map(rowToWisdom);
}

export function searchWisdom(db: DatabaseSync, query: string, limit = 10): ProjectWisdom[] {
  return ftsSearch(db, {
    table: "project_wisdom",
    ftsTable: "project_wisdom_fts",
    likeColumns: ["title", "description"],
    mapRow: rowToWisdom,
    query,
    limit,
  });
}

export function upsertWisdom(
  db: DatabaseSync,
  params: {
    projectId?: string | null;
    wisdomType: string;
    title: string;
    description: string;
    confidence: number;
    sourceProgressIds: number[];
  },
): ProjectWisdom {
  // Global wisdom (null projectId) uses title-only dedup since UNIQUE(NULL, title) doesn't work in SQLite
  const existing = params.projectId
    ? (db
        .prepare("SELECT * FROM project_wisdom WHERE project_id = ? AND title = ?")
        .get(params.projectId, params.title) as any)
    : (db
        .prepare("SELECT * FROM project_wisdom WHERE project_id IS NULL AND title = ?")
        .get(params.title) as any);

  if (existing) {
    // Merge: bump count, update confidence, append source IDs
    const oldIds: number[] = existing.source_progress_ids
      ? JSON.parse(existing.source_progress_ids)
      : [];
    const mergedIds = [...new Set([...oldIds, ...params.sourceProgressIds])];
    const newConfidence = Math.min(1.0, Math.max(existing.confidence, params.confidence));

    db.prepare(`
      UPDATE project_wisdom
      SET description = ?, confidence = ?, occurrence_count = occurrence_count + 1,
          source_progress_ids = ?, last_confirmed_at = datetime('now')
      WHERE id = ?
    `).run(params.description, newConfidence, JSON.stringify(mergedIds), existing.id);

    return rowToWisdom(db.prepare("SELECT * FROM project_wisdom WHERE id = ?").get(existing.id));
  }

  const result = db
    .prepare(`
    INSERT INTO project_wisdom (project_id, wisdom_type, title, description, confidence, source_progress_ids)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
    .run(
      params.projectId ?? null,
      params.wisdomType,
      params.title,
      params.description,
      params.confidence,
      JSON.stringify(params.sourceProgressIds),
    );

  return rowToWisdom(
    db.prepare("SELECT * FROM project_wisdom WHERE id = ?").get(Number(result.lastInsertRowid)),
  );
}

/**
 * Get global (cross-project) wisdom items.
 */
export function getGlobalWisdom(
  db: DatabaseSync,
  options?: { onlyActive?: boolean; limit?: number },
): ProjectWisdom[] {
  const limit = options?.limit ?? 50;
  const where = options?.onlyActive
    ? "WHERE project_id IS NULL AND status = 'active'"
    : "WHERE project_id IS NULL";
  const rows = db
    .prepare(`SELECT * FROM project_wisdom ${where} ORDER BY confidence DESC LIMIT ?`)
    .all(limit) as any[];
  return rows.map(rowToWisdom);
}

// ── LLM prompt ──────────────────────────────────────────────

const WISDOM_PROMPT = (projectName: string, progressText: string, existingWisdom: string) => `\
从以下项目进展记录中提炼可复用的经验教训、模式和约束。

项目：${projectName}

进展记录：
${progressText}

已有的wisdom（避免重复，如果是更新请设 is_update=true 并填 update_title）：
${existingWisdom || "无"}

返回 JSON 数组（只返回JSON，不要其他内容）：
[
  {
    "wisdom_type": "lesson|pattern|constraint|insight|resource",
    "title": "简短标题（唯一键，和已有wisdom的title一致则视为更新）",
    "description": "详细描述，包含具体的上下文和应用场景",
    "confidence": 0.5,
    "is_update": false,
    "update_id": null
  }
]

规则：
- 只提取真正有复用价值的经验，不要复述工作内容
- lesson: 踩坑后学到的教训
- pattern: 反复出现的有效做法
- constraint: 技术或业务约束
- insight: 设计或架构层面的洞察
- resource: 有用的工具、库或参考资料
- 如果没有值得提炼的wisdom，返回空数组 []
- confidence: 0.3-0.9，根据证据强度设定`;

// ── Distill wisdom for a project ────────────────────────────

export async function distillWisdom(params: {
  db: DatabaseSync;
  projectId: string;
  projectName: string;
  ollamaConfig: OllamaConfig;
  maxProgressRecords?: number;
}): Promise<WisdomDistillResult> {
  const { db, projectId, projectName, ollamaConfig } = params;
  const maxRecords = params.maxProgressRecords ?? 20;

  // Get undistilled progress
  const records = getRecentProgress(db, projectId, {
    limit: maxRecords,
    onlyUndistilled: true,
  });

  if (records.length === 0) {
    return { created: 0, updated: 0, progressIdsDistilled: [] };
  }

  // Build progress text for LLM
  const progressText = records
    .map(
      (r) =>
        `[${r.createdAt}] 完成: ${r.workDone}${r.discovery ? ` | 发现: ${r.discovery}` : ""}${r.blockers ? ` | 阻塞: ${r.blockers}` : ""}${r.nextActions ? ` | 后续: ${r.nextActions}` : ""}`,
    )
    .join("\n");

  // Get existing wisdom for dedup context
  const existing = getWisdomByProject(db, projectId, { onlyActive: true });
  const existingText = existing
    .map((w) => `- [${w.wisdomType}] ${w.title}: ${w.description}`)
    .join("\n");

  // Call LLM
  const extractions = await ollamaGenerateJSON<RawWisdomExtraction[]>(
    ollamaConfig,
    WISDOM_PROMPT(projectName, progressText, existingText),
  );

  if (!Array.isArray(extractions) || extractions.length === 0) {
    // No wisdom found, but still mark progress as distilled
    markDistilled(
      db,
      records.map((r) => r.id),
    );
    return { created: 0, updated: 0, progressIdsDistilled: records.map((r) => r.id) };
  }

  let created = 0;
  let updated = 0;
  const progressIds = records.map((r) => r.id);

  for (const raw of extractions) {
    if (!raw.title || !raw.description || !raw.wisdom_type) continue;

    const wisdom = upsertWisdom(db, {
      projectId,
      wisdomType: raw.wisdom_type,
      title: raw.title,
      description: raw.description,
      confidence: Math.max(0.1, Math.min(1.0, raw.confidence ?? 0.5)),
      sourceProgressIds: progressIds,
    });

    if (wisdom.occurrenceCount > 1) {
      updated++;
    } else {
      created++;
    }
  }

  // Mark progress records as distilled
  markDistilled(db, progressIds);

  return { created, updated, progressIdsDistilled: progressIds };
}

// ── Distill all active projects ─────────────────────────────

export async function distillAllProjects(params: {
  db: DatabaseSync;
  ollamaConfig: OllamaConfig;
  logger?: { info?: (...args: any[]) => void; warn?: (...args: any[]) => void };
}): Promise<{ totalCreated: number; totalUpdated: number; projectsProcessed: number }> {
  const { db, ollamaConfig, logger } = params;
  const projects = getActiveProjects(db);

  let totalCreated = 0;
  let totalUpdated = 0;
  let projectsProcessed = 0;

  for (const project of projects) {
    try {
      const result = await distillWisdom({
        db,
        projectId: project.id,
        projectName: project.name,
        ollamaConfig,
      });

      if (result.created > 0 || result.updated > 0) {
        logger?.info?.(
          `task-memory: wisdom distilled for "${project.name}": ${result.created} new, ${result.updated} updated`,
        );
        totalCreated += result.created;
        totalUpdated += result.updated;
        projectsProcessed++;
      }
    } catch (err) {
      logger?.warn?.(
        `task-memory: wisdom distillation failed for "${project.name}": ${String(err)}`,
      );
    }
  }

  return { totalCreated, totalUpdated, projectsProcessed };
}
