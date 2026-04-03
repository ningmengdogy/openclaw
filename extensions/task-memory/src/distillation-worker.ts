/**
 * Worker thread for running 14b distillation tasks.
 * Each worker opens its own DatabaseSync connection (WAL mode).
 *
 * Usage from main thread:
 *   const worker = new Worker('./src/distillation-worker.ts');
 *   worker.postMessage({ type: 'distill', ...params });
 *   worker.on('message', (msg) => { if (msg.type === 'done') ... });
 *
 * This file can also be imported directly for the distillation logic
 * (used in tests without spawning a real worker).
 */

import { DatabaseSync } from "node:sqlite";
import { parentPort, isMainThread } from "node:worker_threads";
import { ollamaGenerateJSON, type OllamaConfig } from "./ollama.ts";

// ── Types ───────────────────────────────────────────────────

export interface DistillRequest {
  type: "distill";
  dbPath: string;
  ollamaConfig: OllamaConfig;
  sessionId: string;
  triggerPct: number;
  conversationSegment: string;
  previousSummary?: string;
  existingProjects: Array<{ id: string; name: string; aliases: string[]; status: string }>;
}

export interface DistillResponse {
  type: "done" | "error";
  triggerPct: number;
  packageId?: number;
  error?: string;
}

// ── Prompts ─────────────────────────────────────────────────

function firstDistillPrompt(projectsJson: string, segment: string): string {
  return `\
你是对话分析助手。从对话片段中提取结构化记忆。

已有项目：
${projectsJson}

对话内容（上下文0-30%段）：
${segment}

提取以下内容并返回 JSON（只返回JSON，不要其他内容）：
{
  "core_conclusions": "本段最重要的1-3条结论，一段话",
  "task_changes": [
    {
      "project_name": "项目名",
      "change_type": "status|progress|blocker|completion",
      "description": "具体变化描述"
    }
  ],
  "fact_updates": [
    {
      "fact_type": "date|location|person|number|decision|assertion|other",
      "subject": "主体",
      "predicate": "关系",
      "value": "值",
      "context": "来源上下文（一句话）",
      "confidence": 0.9
    }
  ],
  "new_progress": [
    {
      "project_name": "项目名",
      "work_done": "做了什么",
      "discovery": "发现了什么（可省略）",
      "blockers": "阻塞点（可省略）",
      "next_actions": "下一步",
      "significance": 0.7
    }
  ],
  "current_topic": "当前正在讨论什么（用于衔接）"
}

注意：
- 如果对话中没有明确的项目相关内容，相应数组可以为空
- 只提取明确出现的信息，不推测`;
}

function incrementalDistillPrompt(
  previousSummary: string,
  segment: string,
  triggerPct: number,
  isThirdPass: boolean,
): string {
  const thirdExtra = isThirdPass ? "\n4. 生成完整的会话交接描述，供下一个上下文窗口无缝衔接" : "";

  return `\
你是对话分析助手。基于前次蒸馏结果，对新增对话片段做增量提取。

前次蒸馏摘要：
${previousSummary}

新增对话片段（${triggerPct}%段）：
${segment}

任务：
1. 提取新增片段中的新信息（不要重复前次已有内容）
2. 检查新内容是否修正了前次结论（如有，标注 correction=true）
3. 检查是否存在矛盾（如有，标注 contradiction=true）${thirdExtra}

返回 JSON（只返回JSON，不要其他内容）：
{
  "core_conclusions": "本段核心结论",
  "task_changes": [{"project_name":"","change_type":"","description":""}],
  "fact_updates": [{"fact_type":"","subject":"","predicate":"","value":"","context":"","confidence":0.9}],
  "new_progress": [{"project_name":"","work_done":"","next_actions":"","significance":0.7}],
  "current_topic": "当前话题状态",
  "corrections": ["修正了前次哪条结论"],
  "contradictions": ["发现了哪些矛盾"]
}`;
}

// ── Core distillation logic ─────────────────────────────────

export interface DistillationResult {
  coreConclusions: string;
  taskChanges: string;
  factUpdates: string;
  currentTopic: string;
  /** Raw new_progress array from LLM output, for writing to project_progress table */
  newProgress: Array<{
    project_name: string;
    work_done: string;
    discovery?: string;
    blockers?: string;
    next_actions?: string;
    significance?: number;
  }>;
}

export async function runDistillation(params: {
  ollamaConfig: OllamaConfig;
  triggerPct: number;
  conversationSegment: string;
  previousSummary?: string;
  existingProjects: Array<{ id: string; name: string; aliases: string[]; status: string }>;
}): Promise<DistillationResult> {
  const { ollamaConfig, triggerPct, conversationSegment, previousSummary, existingProjects } =
    params;
  const projectsJson = JSON.stringify(existingProjects);

  let prompt: string;
  if (triggerPct === 30 || !previousSummary) {
    prompt = firstDistillPrompt(projectsJson, conversationSegment);
  } else {
    prompt = incrementalDistillPrompt(
      previousSummary,
      conversationSegment,
      triggerPct,
      triggerPct === 90,
    );
  }

  const raw = await ollamaGenerateJSON<Record<string, unknown>>(ollamaConfig, prompt, {
    numPredict: 8192, // thinking models need budget for reasoning + JSON output
  });

  // Parse new_progress safely: must be an array of objects
  const rawProgress = Array.isArray(raw.new_progress) ? raw.new_progress : [];
  const newProgress = rawProgress
    .filter((p: any) => p && typeof p === "object" && typeof p.project_name === "string")
    .map((p: any) => ({
      project_name: String(p.project_name),
      work_done: String(p.work_done ?? ""),
      discovery: p.discovery ? String(p.discovery) : undefined,
      blockers: p.blockers ? String(p.blockers) : undefined,
      next_actions: p.next_actions ? String(p.next_actions) : undefined,
      significance: typeof p.significance === "number" ? p.significance : 0.5,
    }));

  return {
    coreConclusions: String(raw.core_conclusions ?? ""),
    taskChanges: JSON.stringify(raw.task_changes ?? []),
    factUpdates: JSON.stringify(raw.fact_updates ?? []),
    currentTopic: String(raw.current_topic ?? ""),
    newProgress,
  };
}

/**
 * Persist new_progress items from distillation into the project_progress table.
 * Matches project_name against existing projects; skips unmatched entries.
 */
function persistNewProgress(
  db: DatabaseSync,
  sessionId: string,
  existingProjects: Array<{ id: string; name: string; aliases: string[]; status: string }>,
  newProgress: DistillationResult["newProgress"],
): void {
  if (newProgress.length === 0) return;

  const insertStmt = db.prepare(
    `INSERT INTO project_progress (project_id, session_id, work_done, discovery, blockers, next_actions, significance)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );

  for (const p of newProgress) {
    if (!p.work_done) continue;

    // Match project by name or alias (case-insensitive)
    const nameLower = p.project_name.toLowerCase();
    const matched = existingProjects.find(
      (proj) =>
        proj.name.toLowerCase() === nameLower ||
        proj.aliases.some((a) => a.toLowerCase() === nameLower),
    );
    if (!matched) continue;

    try {
      insertStmt.run(
        matched.id,
        sessionId,
        p.work_done,
        p.discovery ?? null,
        p.blockers ?? null,
        p.next_actions ?? null,
        p.significance ?? 0.5,
      );
    } catch {
      // Skip individual insert failures (e.g. constraint violations)
    }
  }
}

/**
 * Run distillation and write result to rebirth_packages table.
 * Also persists new_progress to project_progress table so wisdom distillation can see them.
 */
export async function distillAndStore(params: DistillRequest): Promise<number> {
  const db = new DatabaseSync(params.dbPath);

  try {
    const result = await runDistillation({
      ollamaConfig: params.ollamaConfig,
      triggerPct: params.triggerPct,
      conversationSegment: params.conversationSegment,
      previousSummary: params.previousSummary,
      existingProjects: params.existingProjects,
    });

    const insertResult = db
      .prepare(
        `INSERT INTO rebirth_packages (session_id, trigger_pct, core_conclusions, task_changes, fact_updates, current_topic)
       VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.sessionId,
        params.triggerPct,
        result.coreConclusions,
        result.taskChanges,
        result.factUpdates,
        result.currentTopic,
      );

    // Write new_progress to project_progress so wisdom distillation can consume them
    persistNewProgress(db, params.sessionId, params.existingProjects, result.newProgress);

    return Number(insertResult.lastInsertRowid);
  } finally {
    db.close();
  }
}

// ── Worker thread message handler ───────────────────────────

if (!isMainThread && parentPort) {
  parentPort.on("message", async (msg: DistillRequest) => {
    if (msg.type !== "distill") return;

    try {
      const packageId = await distillAndStore(msg);
      parentPort!.postMessage({
        type: "done",
        triggerPct: msg.triggerPct,
        packageId,
      } satisfies DistillResponse);
    } catch (err) {
      parentPort!.postMessage({
        type: "error",
        triggerPct: msg.triggerPct,
        error: `${String(err)}${(err as any)?.cause ? ` [cause: ${String((err as any).cause)}]` : ""}`,
      } satisfies DistillResponse);
    }
  });
}
