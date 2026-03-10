import { writeFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

/**
 * Estimate token count for mixed CJK/English text.
 * CJK ~0.6 tokens/char, English ~0.25 tokens/char.
 * Safety margin: effective limit is 90% of maxTokens.
 */
export function estimateTokens(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
  const others = text.length - cjk;
  return Math.ceil(cjk * 0.6 + others * 0.25);
}

interface ProjectSummary {
  id: string;
  name: string;
  status: string;
  lastWorkDone: string | null;
  blockers: string | null;
  nextActions: string | null;
  lastActiveAt: string;
  significance: number;
}

interface NextStepRow {
  description: string;
  priority: string;
  project_name: string | null;
}

interface CompletedRow {
  name: string;
  work_done: string;
  created_at: string;
}

function statusEmoji(status: string): string {
  switch (status) {
    case "active":
      return "🟢";
    case "paused":
      return "⏸";
    case "completed":
      return "✅";
    case "archived":
      return "📦";
    default:
      return "🟡";
  }
}

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 1) + "…";
}

function getActiveProjectSummaries(db: DatabaseSync, workspace?: string): ProjectSummary[] {
  const wsFilter = workspace ? " AND p.workspace = ?" : "";
  const params = workspace ? [workspace] : [];
  const rows = db
    .prepare(`
    SELECT
      p.id, p.name, p.status, p.last_active_at,
      pp.work_done, pp.blockers, pp.next_actions, pp.significance
    FROM projects p
    LEFT JOIN (
      SELECT project_id, work_done, blockers, next_actions, significance,
        ROW_NUMBER() OVER (PARTITION BY project_id ORDER BY id DESC) as rn
      FROM project_progress
    ) pp ON p.id = pp.project_id AND pp.rn = 1
    WHERE p.status IN ('active', 'paused')${wsFilter}
    ORDER BY pp.significance DESC NULLS LAST, p.last_active_at DESC
  `)
    .all(...params) as any[];

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    status: r.status,
    lastWorkDone: r.work_done ?? null,
    blockers: r.blockers ?? null,
    nextActions: r.next_actions ?? null,
    lastActiveAt: r.last_active_at,
    significance: r.significance ?? 0,
  }));
}

function getPendingNextSteps(db: DatabaseSync, limit = 10, workspace?: string): NextStepRow[] {
  const wsFilter = workspace ? " AND p.workspace = ?" : "";
  const params: any[] = workspace ? [workspace, limit] : [limit];
  return db
    .prepare(`
    SELECT ns.description, ns.priority, p.name as project_name
    FROM next_steps ns
    LEFT JOIN projects p ON ns.project_id = p.id
    WHERE ns.status = 'pending'${wsFilter}
    ORDER BY
      CASE ns.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
      ns.created_at DESC
    LIMIT ?
  `)
    .all(...params) as NextStepRow[];
}

function getRecentCompleted(db: DatabaseSync, limit = 3, workspace?: string): CompletedRow[] {
  const wsFilter = workspace ? " AND p.workspace = ?" : "";
  const params: any[] = workspace ? [workspace, limit] : [limit];
  return db
    .prepare(`
    SELECT p.name, pp.work_done, pp.created_at
    FROM project_progress pp
    JOIN projects p ON pp.project_id = p.id
    WHERE p.status = 'completed'${wsFilter}
    ORDER BY pp.id DESC
    LIMIT ?
  `)
    .all(...params) as CompletedRow[];
}

/**
 * Build the TASK_STATE.md content.
 * Hard limit: maxTokens (default 2000, safety margin applied internally).
 */
export function buildTaskStateContent(
  db: DatabaseSync,
  maxTokens = 2000,
  workspace?: string,
): string {
  const effectiveMax = Math.floor(maxTokens * 0.9); // 10% safety margin
  const projects = getActiveProjectSummaries(db, workspace);
  const steps = getPendingNextSteps(db, 10, workspace);
  const completed = getRecentCompleted(db, 3, workspace);

  const now = new Date().toISOString().replace("T", " ").slice(0, 19);
  const lines: string[] = [];

  lines.push(`# TASK_STATE`);
  lines.push(`更新时间：${now} · 活跃项目：${projects.length}个 · 待办：${steps.length}条`);
  lines.push("");
  lines.push("---");
  lines.push("");

  // Active projects
  if (projects.length > 0) {
    lines.push("## 活跃项目");
    lines.push("");
    for (const p of projects) {
      lines.push(`### [${p.id.slice(0, 12)}] ${p.name}`);
      lines.push(`状态：${statusEmoji(p.status)} ${p.status}`);
      if (p.lastWorkDone) lines.push(`最后进展：${truncate(p.lastWorkDone, 60)}`);
      if (p.blockers) lines.push(`阻塞：${truncate(p.blockers, 60)}`);
      if (p.nextActions) lines.push(`下一步：${truncate(p.nextActions, 60)}`);
      lines.push(`更新于：${p.lastActiveAt.slice(0, 10)}`);
      lines.push("");

      // Check token budget
      if (estimateTokens(lines.join("\n")) > effectiveMax) {
        // Remove this project entry and stop
        const headerIdx = lines.lastIndexOf(`### [${p.id.slice(0, 12)}] ${p.name}`);
        if (headerIdx >= 0) lines.splice(headerIdx);
        lines.push(`（还有 ${projects.length - projects.indexOf(p)} 个项目，已省略）`);
        lines.push("");
        break;
      }
    }
    lines.push("---");
    lines.push("");
  }

  // Pending next steps
  if (steps.length > 0 && estimateTokens(lines.join("\n")) < effectiveMax) {
    lines.push("## 待办队列");
    lines.push("");
    for (const s of steps) {
      const proj = s.project_name ? ` · [${s.project_name}]` : "";
      lines.push(`- [ ] [${s.priority}] ${truncate(s.description, 60)}${proj}`);

      if (estimateTokens(lines.join("\n")) > effectiveMax) {
        lines.pop();
        lines.push(`（还有更多待办，已省略）`);
        break;
      }
    }
    lines.push("");
    lines.push("---");
    lines.push("");
  }

  // Recent completed
  if (completed.length > 0 && estimateTokens(lines.join("\n")) < effectiveMax) {
    lines.push("## 已完成（最近）");
    lines.push("");
    for (const c of completed) {
      lines.push(`- ✅ [${c.name}] ${truncate(c.work_done, 50)} · ${c.created_at.slice(0, 10)}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Write TASK_STATE.md to disk.
 */
export function rebuildTaskState(
  db: DatabaseSync,
  outputPath: string,
  maxTokens = 2000,
  workspace?: string,
): void {
  const content = buildTaskStateContent(db, maxTokens, workspace);
  writeFileSync(outputPath, content, "utf-8");
}

/**
 * Assemble a lightweight context snippet for prompt injection.
 * Phase 1: ~300 tokens overview (fixed injection every session).
 * Phase 2: ~1200 tokens detail (triggered when project-related).
 */
export function assembleContextSnippet(
  db: DatabaseSync,
  phase: 1 | 2,
  projectId?: string,
  workspace?: string,
): string {
  if (phase === 1) {
    return buildTaskStateContent(db, 300, workspace);
  }

  // Phase 2: detailed info for a specific project
  if (!projectId) return "";

  const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId) as any;
  if (!project) return "";

  const progress = db
    .prepare(`
    SELECT work_done, discovery, blockers, next_actions, significance, created_at
    FROM project_progress
    WHERE project_id = ?
    ORDER BY id DESC
    LIMIT 5
  `)
    .all(projectId) as any[];

  const wisdom = db
    .prepare(`
    SELECT wisdom_type, title, description, confidence
    FROM project_wisdom
    WHERE project_id = ? AND status = 'active'
    ORDER BY confidence DESC
    LIMIT 5
  `)
    .all(projectId) as any[];

  const lines: string[] = [];
  lines.push(`## 项目详情：${project.name}`);
  lines.push("");

  if (progress.length > 0) {
    lines.push("### 最近进展");
    for (const p of progress) {
      lines.push(`- ${truncate(p.work_done, 80)} (${p.created_at.slice(0, 10)})`);
      if (p.discovery) lines.push(`  发现：${truncate(p.discovery, 60)}`);
      if (p.blockers) lines.push(`  阻塞：${truncate(p.blockers, 60)}`);
    }
    lines.push("");
  }

  if (wisdom.length > 0) {
    lines.push("### 经验智慧");
    for (const w of wisdom) {
      lines.push(`- [${w.wisdom_type}] ${w.title} (${(w.confidence * 100).toFixed(0)}%)`);
      lines.push(`  ${truncate(w.description, 80)}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}
