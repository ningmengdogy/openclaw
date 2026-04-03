import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { ollamaGenerateJSON, type OllamaConfig } from "./ollama";
import type { Project, ProjectInput } from "./types";

function rowToProject(row: any): Project {
  return {
    id: row.id,
    name: row.name,
    aliases: JSON.parse(row.aliases),
    status: row.status,
    description: row.description ?? undefined,
    objectives: JSON.parse(row.objectives),
    ownerId: row.owner_id ?? undefined,
    firstMentionedAt: row.first_mentioned_at,
    lastActiveAt: row.last_active_at,
    totalSessions: row.total_sessions,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createProject(db: DatabaseSync, input: ProjectInput): Project {
  const id = `proj-${Date.now()}-${randomUUID().substring(0, 8)}`;
  const now = input.firstMentionedAt;

  db.prepare(`
    INSERT INTO projects (id, name, aliases, description, objectives, owner_id, workspace, first_mentioned_at, last_active_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.name,
    JSON.stringify(input.aliases ?? []),
    input.description ?? null,
    JSON.stringify(input.objectives ?? []),
    input.ownerId ?? null,
    input.workspace ?? null,
    now,
    now,
  );

  return getProjectById(db, id)!;
}

export function getProjectById(db: DatabaseSync, id: string): Project | null {
  const row = db.prepare("SELECT * FROM projects WHERE id = ?").get(id);
  return row ? rowToProject(row) : null;
}

export function getActiveProjects(db: DatabaseSync, workspace?: string): Project[] {
  if (workspace) {
    const rows = db
      .prepare(
        "SELECT * FROM projects WHERE status = 'active' AND workspace = ? ORDER BY last_active_at DESC",
      )
      .all(workspace) as any[];
    return rows.map(rowToProject);
  }
  const rows = db
    .prepare("SELECT * FROM projects WHERE status = 'active' ORDER BY last_active_at DESC")
    .all() as any[];
  return rows.map(rowToProject);
}

export function getAllProjects(db: DatabaseSync): Project[] {
  const rows = db.prepare("SELECT * FROM projects ORDER BY last_active_at DESC").all() as any[];
  return rows.map(rowToProject);
}

export function touchProject(db: DatabaseSync, projectId: string): void {
  db.prepare(`
    UPDATE projects
    SET last_active_at = datetime('now'),
        total_sessions = total_sessions + 1,
        updated_at = datetime('now')
    WHERE id = ?
  `).run(projectId);
}

export function updateProjectStatus(db: DatabaseSync, projectId: string, status: string): void {
  db.prepare("UPDATE projects SET status = ?, updated_at = datetime('now') WHERE id = ?").run(
    status,
    projectId,
  );
}

/**
 * Rule-based project identification (fallback when LLM is unavailable).
 * Matches project names and aliases against transcript text.
 */
export function identifyProjectsByRules(
  transcript: string,
  projects: Project[],
): Array<{ project: Project; isNew: false }> {
  const text = transcript.toLowerCase();
  return projects
    .filter((p) => {
      const targets = [p.name, ...p.aliases].map((s) => s.toLowerCase());
      return targets.some((t) => text.includes(t));
    })
    .map((project) => ({ project, isNew: false as const }));
}

// ── LLM-based identification (9b) ──────────────────────────

interface RawIdentifiedProject {
  name: string;
  is_new: boolean;
  matched_id: string | null;
  confidence: number;
}

const PROJECT_IDENTIFY_PROMPT = (existingJson: string, transcript: string) => `\
你是项目识别助手。从对话中识别涉及了哪些项目。

已有项目列表：
${existingJson}

对话内容：
${transcript}

返回 JSON（只返回JSON，不要其他内容）：
{
  "identified": [
    {
      "name": "项目名",
      "is_new": false,
      "matched_id": "proj-xxx 或 null",
      "confidence": 0.9
    }
  ]
}

规则：
- 置信度 < 0.6 的不返回
- 项目名要和已有列表做模糊匹配（考虑别名）
- 新项目只在对话中有明确新目标描述时才创建`;

/**
 * Identify projects from transcript using 9b LLM, with rule-based fallback.
 */
export async function identifyProjects(params: {
  transcript: string;
  existingProjects: Project[];
  db: DatabaseSync;
  ollamaConfig: OllamaConfig;
}): Promise<Array<{ project: Project; isNew: boolean }>> {
  const { transcript, existingProjects, db, ollamaConfig } = params;

  try {
    const existingJson = JSON.stringify(
      existingProjects.map((p) => ({
        id: p.id,
        name: p.name,
        aliases: p.aliases,
        status: p.status,
      })),
    );

    const result = await ollamaGenerateJSON<{ identified: RawIdentifiedProject[] }>(
      ollamaConfig,
      PROJECT_IDENTIFY_PROMPT(existingJson, transcript),
    );

    const output: Array<{ project: Project; isNew: boolean }> = [];

    for (const item of result.identified) {
      if (item.confidence < 0.6) continue;

      if (!item.is_new && item.matched_id) {
        const existing = existingProjects.find((p) => p.id === item.matched_id);
        if (existing) {
          output.push({ project: existing, isNew: false });
        }
      } else if (!item.is_new) {
        // Try fuzzy match by name
        const match = existingProjects.find(
          (p) =>
            p.name.toLowerCase() === item.name.toLowerCase() ||
            p.aliases.some((a) => a.toLowerCase() === item.name.toLowerCase()),
        );
        if (match) {
          output.push({ project: match, isNew: false });
        }
      } else {
        // New project
        const newProject = createProject(db, {
          name: item.name,
          firstMentionedAt: new Date().toISOString(),
        });
        output.push({ project: newProject, isNew: true });
      }
    }

    return output;
  } catch {
    // Fallback to rule-based matching
    return identifyProjectsByRules(transcript, existingProjects);
  }
}
