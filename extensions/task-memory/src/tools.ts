import type { DatabaseSync } from "node:sqlite";
import { ftsSearch } from "./fts-search";

interface ToolResult {
  content: Array<{ type: "text"; text: string }>;
}

/**
 * task_memory_search — FTS search across facts, wisdom, and progress.
 */
export function createTaskMemorySearchTool(db: DatabaseSync, workspace: string) {
  return {
    name: "task_memory_search",
    label: "任务记忆搜索",
    description:
      "Search task memory (facts, wisdom, progress) by keyword. Use when you need to recall past decisions, project knowledge, learned patterns, or historical progress.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search keyword (Chinese or English)" },
        scope: {
          type: "string",
          enum: ["all", "facts", "wisdom", "progress"],
          description: "Which memory type to search. Default: all",
        },
        limit: { type: "number", description: "Max results per type (default 10)" },
      },
      required: ["query"],
    },
    async handler(input: { query: string; scope?: string; limit?: number }): Promise<ToolResult> {
      const limit = Math.min(input.limit ?? 10, 30);
      const scope = input.scope ?? "all";
      const results: string[] = [];

      if (scope === "all" || scope === "facts") {
        const wsFilter = workspace ? " AND workspace = ?" : "";
        const wsParams = workspace ? [workspace] : [];
        let facts: any[];
        if (input.query.length < 3) {
          const pattern = `%${input.query}%`;
          facts = db
            .prepare(
              `SELECT * FROM facts WHERE (subject LIKE ? OR predicate LIKE ? OR value LIKE ?)${wsFilter} ORDER BY pinned DESC, confidence DESC LIMIT ?`,
            )
            .all(pattern, pattern, pattern, ...wsParams, limit) as any[];
        } else {
          facts = db
            .prepare(
              `SELECT f.* FROM facts f JOIN facts_fts fts ON f.id = fts.rowid WHERE facts_fts MATCH ?${wsFilter.replace("workspace", "f.workspace")} ORDER BY f.pinned DESC, rank LIMIT ?`,
            )
            .all(input.query, ...wsParams, limit) as any[];
        }
        if (facts.length > 0) {
          results.push(`## 事实 (${facts.length} 条)`);
          for (const f of facts) {
            results.push(
              `- [${f.fact_type}] ${f.subject} → ${f.predicate} = ${f.value}${f.pinned ? " 📌" : ""} (置信度: ${f.confidence})`,
            );
          }
          results.push("");
        }
      }

      if (scope === "all" || scope === "wisdom") {
        const projFilter = workspace
          ? `AND (w.project_id IN (SELECT id FROM projects WHERE workspace = ?) OR w.project_id IS NULL)`
          : "";
        const wsParams = workspace ? [workspace] : [];
        let wisdom: any[];
        if (input.query.length < 3) {
          const pattern = `%${input.query}%`;
          wisdom = db
            .prepare(
              `SELECT w.*, p.name as project_name FROM project_wisdom w LEFT JOIN projects p ON w.project_id = p.id WHERE w.status = 'active' AND (w.title LIKE ? OR w.description LIKE ?) ${projFilter} ORDER BY w.confidence DESC LIMIT ?`,
            )
            .all(pattern, pattern, ...wsParams, limit) as any[];
        } else {
          wisdom = db
            .prepare(
              `SELECT w.*, p.name as project_name FROM project_wisdom w LEFT JOIN projects p ON w.project_id = p.id JOIN wisdom_fts wf ON w.id = wf.rowid WHERE wisdom_fts MATCH ? AND w.status = 'active' ${projFilter} ORDER BY rank LIMIT ?`,
            )
            .all(input.query, ...wsParams, limit) as any[];
        }
        if (wisdom.length > 0) {
          results.push(`## 经验智慧 (${wisdom.length} 条)`);
          for (const w of wisdom) {
            const proj = w.project_name ? ` [${w.project_name}]` : " [全局]";
            results.push(`- [${w.wisdom_type}] ${w.title}${proj} (置信度: ${w.confidence})`);
            results.push(`  ${w.description}`);
          }
          results.push("");
        }
      }

      if (scope === "all" || scope === "progress") {
        const projFilter = workspace ? " AND p.workspace = ?" : "";
        const wsParams = workspace ? [workspace] : [];
        let progress: any[];
        if (input.query.length < 3) {
          const pattern = `%${input.query}%`;
          progress = db
            .prepare(
              `SELECT pp.*, p.name as project_name FROM project_progress pp JOIN projects p ON pp.project_id = p.id WHERE (pp.work_done LIKE ? OR pp.next_actions LIKE ? OR pp.discovery LIKE ?)${projFilter} ORDER BY pp.id DESC LIMIT ?`,
            )
            .all(pattern, pattern, pattern, ...wsParams, limit) as any[];
        } else {
          progress = db
            .prepare(
              `SELECT pp.*, p.name as project_name FROM project_progress pp JOIN projects p ON pp.project_id = p.id JOIN progress_fts pf ON pp.id = pf.rowid WHERE progress_fts MATCH ?${projFilter} ORDER BY rank LIMIT ?`,
            )
            .all(input.query, ...wsParams, limit) as any[];
        }
        if (progress.length > 0) {
          results.push(`## 进展记录 (${progress.length} 条)`);
          for (const p of progress) {
            results.push(
              `- [${p.project_name}] ${p.work_done} (${(p.created_at || "").slice(0, 10)})`,
            );
            if (p.discovery) results.push(`  发现: ${p.discovery}`);
            if (p.blockers) results.push(`  阻塞: ${p.blockers}`);
          }
          results.push("");
        }
      }

      if (results.length === 0) {
        results.push(`未找到与 "${input.query}" 相关的记忆。`);
      }

      return { content: [{ type: "text", text: results.join("\n") }] };
    },
  };
}

/**
 * task_memory_get — Get detailed memory for a specific project.
 */
export function createTaskMemoryGetTool(db: DatabaseSync, workspace: string) {
  return {
    name: "task_memory_get",
    label: "获取项目记忆",
    description:
      "Get detailed task memory for a project: recent progress, facts, wisdom, and pending tasks. Use when you need full context about a specific project.",
    parameters: {
      type: "object",
      properties: {
        project: { type: "string", description: "Project name or ID" },
      },
      required: ["project"],
    },
    async handler(input: { project: string }): Promise<ToolResult> {
      // Find project by name or ID
      const wsFilter = workspace ? " AND workspace = ?" : "";
      const wsParams = workspace ? [workspace] : [];
      let project = db
        .prepare(`SELECT * FROM projects WHERE id = ?${wsFilter}`)
        .get(input.project, ...wsParams) as any;

      if (!project) {
        const pattern = `%${input.project}%`;
        project = db
          .prepare(
            `SELECT * FROM projects WHERE (name LIKE ? OR aliases LIKE ?)${wsFilter} LIMIT 1`,
          )
          .get(pattern, pattern, ...wsParams) as any;
      }

      if (!project) {
        return { content: [{ type: "text", text: `未找到项目: "${input.project}"` }] };
      }

      const lines: string[] = [];
      lines.push(`# ${project.name}`);
      lines.push(
        `状态: ${project.status} | 会话数: ${project.total_sessions} | 最近活跃: ${project.last_active_at}`,
      );
      if (project.description) lines.push(`描述: ${project.description}`);
      const aliases = JSON.parse(project.aliases || "[]");
      if (aliases.length) lines.push(`别名: ${aliases.join(", ")}`);
      const objectives = JSON.parse(project.objectives || "[]");
      if (objectives.length) lines.push(`目标: ${objectives.join("; ")}`);
      lines.push("");

      // Recent progress
      const progress = db
        .prepare(`SELECT * FROM project_progress WHERE project_id = ? ORDER BY id DESC LIMIT 10`)
        .all(project.id) as any[];
      if (progress.length > 0) {
        lines.push(`## 最近进展 (${progress.length} 条)`);
        for (const p of progress) {
          lines.push(
            `- ${p.work_done} (${(p.created_at || "").slice(0, 10)}, 重要性: ${p.significance})`,
          );
          if (p.discovery) lines.push(`  发现: ${p.discovery}`);
          if (p.blockers) lines.push(`  阻塞: ${p.blockers}`);
          if (p.next_actions) lines.push(`  下一步: ${p.next_actions}`);
        }
        lines.push("");
      }

      // Facts
      const facts = db
        .prepare(
          `SELECT * FROM facts WHERE project_id = ? ORDER BY pinned DESC, confidence DESC LIMIT 20`,
        )
        .all(project.id) as any[];
      // Also get workspace-level facts without project_id
      const wsFacts = workspace
        ? (db
            .prepare(
              `SELECT * FROM facts WHERE project_id IS NULL AND workspace = ? AND (subject LIKE ? OR value LIKE ?) ORDER BY pinned DESC, confidence DESC LIMIT 10`,
            )
            .all(workspace, `%${project.name}%`, `%${project.name}%`) as any[])
        : [];
      const allFacts = [...facts, ...wsFacts];
      if (allFacts.length > 0) {
        lines.push(`## 相关事实 (${allFacts.length} 条)`);
        for (const f of allFacts) {
          lines.push(
            `- [${f.fact_type}] ${f.subject} → ${f.predicate} = ${f.value}${f.pinned ? " 📌" : ""}`,
          );
        }
        lines.push("");
      }

      // Wisdom
      const wisdom = db
        .prepare(
          `SELECT * FROM project_wisdom WHERE project_id = ? AND status = 'active' ORDER BY confidence DESC LIMIT 10`,
        )
        .all(project.id) as any[];
      if (wisdom.length > 0) {
        lines.push(`## 经验智慧 (${wisdom.length} 条)`);
        for (const w of wisdom) {
          lines.push(`- [${w.wisdom_type}] ${w.title} (置信度: ${w.confidence})`);
          lines.push(`  ${w.description}`);
        }
        lines.push("");
      }

      // Pending next steps
      const steps = db
        .prepare(
          `SELECT * FROM next_steps WHERE project_id = ? AND status = 'pending' ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END LIMIT 10`,
        )
        .all(project.id) as any[];
      if (steps.length > 0) {
        lines.push(`## 待办 (${steps.length} 条)`);
        for (const s of steps) {
          lines.push(`- [${s.priority}] ${s.description}`);
        }
        lines.push("");
      }

      return { content: [{ type: "text", text: lines.join("\n") }] };
    },
  };
}
