/**
 * Nightly Memory Consolidation (/dream equivalent)
 *
 * Runs once per day (triggered via heartbeat during quiet hours) to:
 * 1. Consolidate session logs into a daily summary
 * 2. Update MEMORY.md with distilled insights
 * 3. Clean up old session logs, rebirth packages, and tool results
 *
 * Inspired by Claude Code's KAIROS /dream skill.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, basename } from "node:path";
import type { DatabaseSync } from "node:sqlite";

// Inline Ollama types to avoid .js/.ts import resolution issues in standalone mode
type OllamaConfig = {
  baseUrl: string;
  model: string;
  timeoutMs?: number;
  noThink?: boolean;
};

async function ollamaGenerate<T>(
  config: OllamaConfig,
  prompt: string,
  opts?: { numPredict?: number; temperature?: number },
): Promise<T> {
  const body: Record<string, unknown> = {
    model: config.model,
    messages: [{ role: "user", content: prompt }],
    stream: false,
    options: { num_predict: opts?.numPredict ?? 1024, temperature: opts?.temperature ?? 0.1 },
  };
  if (config.noThink) body.think = false;

  const resp = await fetch(`${config.baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(config.timeoutMs ?? 120000),
  });
  if (!resp.ok) throw new Error(`Ollama HTTP ${resp.status}`);
  const data = (await resp.json()) as { message?: { content?: string } };
  const content = data.message?.content ?? "";
  const jsonMatch = content.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error("No JSON in response");
  return JSON.parse(jsonMatch[0]) as T;
}

// ── Configuration ──

const SESSION_LOG_RETENTION_DAYS = 7;
const REBIRTH_PACKAGE_RETENTION_DAYS = 14;
const TOOL_RESULT_RETENTION_DAYS = 3;
const CONSOLIDATION_INTERVAL_MS = 20 * 60 * 60 * 1000; // 20 hours (run ~once/day)

// ── Types ──

export interface ConsolidationResult {
  sessionLogsProcessed: number;
  dailySummaryUpdated: boolean;
  memoryMdUpdated: boolean;
  cleanedSessionLogs: number;
  cleanedRebirthPackages: number;
  cleanedToolResults: number;
}

interface Logger {
  info?: (...args: any[]) => void;
  warn?: (...args: any[]) => void;
}

// ── Main entry ──

export async function runNightlyConsolidation(params: {
  db: DatabaseSync;
  workspaceDir: string;
  ollamaConfig: OllamaConfig;
  logger?: Logger;
}): Promise<ConsolidationResult> {
  const { db, workspaceDir, ollamaConfig, logger } = params;
  const result: ConsolidationResult = {
    sessionLogsProcessed: 0,
    dailySummaryUpdated: false,
    memoryMdUpdated: false,
    cleanedSessionLogs: 0,
    cleanedRebirthPackages: 0,
    cleanedToolResults: 0,
  };

  const today = new Date().toISOString().slice(0, 10);
  const memoryDir = join(workspaceDir, "memory");
  const memoryMdPath = join(workspaceDir, "MEMORY.md");

  // 1. Consolidate today's session logs into daily summary
  try {
    const consolidated = await consolidateSessionLogs({
      memoryDir,
      date: today,
      ollamaConfig,
    });
    result.sessionLogsProcessed = consolidated.logsProcessed;
    result.dailySummaryUpdated = consolidated.updated;
    if (consolidated.updated) {
      logger?.info?.(
        `nightly: consolidated ${consolidated.logsProcessed} session logs into daily summary`,
      );
    }
  } catch (err) {
    logger?.warn?.(`nightly: session log consolidation failed: ${String(err)}`);
  }

  // 2. Update MEMORY.md from recent daily logs + progress + wisdom
  try {
    const updated = await updateMemoryMd({
      db,
      memoryDir,
      memoryMdPath,
      workspaceDir,
      ollamaConfig,
    });
    result.memoryMdUpdated = updated;
    if (updated) {
      logger?.info?.("nightly: MEMORY.md updated with distilled insights");
    }
  } catch (err) {
    logger?.warn?.(`nightly: MEMORY.md update failed: ${String(err)}`);
  }

  // 3. Cleanup old data
  try {
    result.cleanedSessionLogs = cleanOldSessionLogs(memoryDir, SESSION_LOG_RETENTION_DAYS);
    result.cleanedRebirthPackages = cleanOldRebirthPackages(db, REBIRTH_PACKAGE_RETENTION_DAYS);
    result.cleanedToolResults = cleanOldToolResults(workspaceDir, TOOL_RESULT_RETENTION_DAYS);

    if (result.cleanedSessionLogs + result.cleanedRebirthPackages + result.cleanedToolResults > 0) {
      logger?.info?.(
        `nightly: cleaned ${result.cleanedSessionLogs} session logs, ${result.cleanedRebirthPackages} rebirth packages, ${result.cleanedToolResults} tool results`,
      );
    }
  } catch (err) {
    logger?.warn?.(`nightly: cleanup failed: ${String(err)}`);
  }

  return result;
}

// ── Step 1: Consolidate session logs ──

async function consolidateSessionLogs(params: {
  memoryDir: string;
  date: string;
  ollamaConfig: OllamaConfig;
}): Promise<{ logsProcessed: number; updated: boolean }> {
  const { memoryDir, date, ollamaConfig } = params;

  if (!existsSync(memoryDir)) {
    return { logsProcessed: 0, updated: false };
  }

  // Find session logs for today (e.g. 2026-04-03-search-verification.md)
  // Exclude the daily summary itself (2026-04-03.md)
  const files = readdirSync(memoryDir)
    .filter((f) => f.startsWith(date + "-") && f.endsWith(".md"))
    .map((f) => join(memoryDir, f));

  if (files.length === 0) {
    return { logsProcessed: 0, updated: false };
  }

  // Read all session logs
  const contents: string[] = [];
  for (const f of files) {
    try {
      const text = readFileSync(f, "utf-8").trim();
      if (text.length > 100) {
        // Take only first 2000 chars per session to limit LLM input
        contents.push(`### ${basename(f)}\n${text.slice(0, 2000)}`);
      }
    } catch {
      // skip unreadable
    }
  }

  if (contents.length === 0) {
    return { logsProcessed: 0, updated: false };
  }

  // Read existing daily summary
  const dailyPath = join(memoryDir, `${date}.md`);
  const existingDaily = existsSync(dailyPath) ? readFileSync(dailyPath, "utf-8") : "";

  // Use Ollama to consolidate
  const prompt = `你是记忆整理助手。将以下 ${contents.length} 个会话记录的关键信息合并到每日总结中。

已有的每日总结：
${existingDaily || "(空)"}

今天的会话记录：
${contents.join("\n\n---\n\n")}

生成更新后的每日总结，JSON 格式（只返回JSON）：
{
  "date": "${date}",
  "summary": "今日关键事项的简洁总结（2-3句话）",
  "progress": ["完成了什么", "..."],
  "decisions": ["做了什么决定", "..."],
  "blockers": ["遇到什么阻塞", "..."],
  "todos": ["待办事项", "..."],
  "insights": ["值得记住的经验/发现", "..."]
}

规则：
- 去重合并，不要重复已有内容
- 只保留有价值的信息，不保留闲聊
- 每个数组最多 5 条
- 如果没有该类信息，返回空数组`;

  try {
    const result = await ollamaGenerate<{
      date: string;
      summary: string;
      progress: string[];
      decisions: string[];
      blockers: string[];
      todos: string[];
      insights: string[];
    }>(ollamaConfig, prompt, { numPredict: 1024, temperature: 0.1 });

    // Build markdown
    const lines: string[] = [`# ${date} 每日记录`, ""];
    if (result.summary) {
      lines.push(`## 概要`, result.summary, "");
    }
    const sections: [string, string[]][] = [
      ["今日进展", result.progress ?? []],
      ["重要决定", result.decisions ?? []],
      ["阻塞问题", result.blockers ?? []],
      ["待办事项", result.todos ?? []],
      ["经验发现", result.insights ?? []],
    ];
    for (const [title, items] of sections) {
      if (items.length > 0) {
        lines.push(`## ${title}`);
        for (const item of items) {
          lines.push(`- ${item}`);
        }
        lines.push("");
      }
    }

    writeFileSync(dailyPath, lines.join("\n"), "utf-8");
    return { logsProcessed: contents.length, updated: true };
  } catch {
    return { logsProcessed: contents.length, updated: false };
  }
}

// ── Step 2: Update MEMORY.md ──

async function updateMemoryMd(params: {
  db: DatabaseSync;
  memoryDir: string;
  memoryMdPath: string;
  workspaceDir: string;
  ollamaConfig: OllamaConfig;
}): Promise<boolean> {
  const { db, memoryDir, memoryMdPath, workspaceDir, ollamaConfig } = params;

  // Gather recent daily logs (last 3 days)
  const recentDays: string[] = [];
  for (let i = 0; i < 3; i++) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    const p = join(memoryDir, `${d}.md`);
    if (existsSync(p)) {
      const text = readFileSync(p, "utf-8").trim();
      if (text.length > 50) {
        recentDays.push(text.slice(0, 1500));
      }
    }
  }

  // Gather active projects + wisdom from DB
  const workspace = basename(workspaceDir);
  const projects = db
    .prepare(
      "SELECT name, status, objectives FROM projects WHERE workspace = ? AND status = 'active'",
    )
    .all(workspace) as any[];
  const wisdom = db
    .prepare(
      `SELECT w.title, w.description, w.wisdom_type, w.confidence
       FROM project_wisdom w
       LEFT JOIN projects p ON w.project_id = p.id
       WHERE (p.workspace = ? OR w.project_id IS NULL) AND w.status = 'active'
       ORDER BY w.confidence DESC LIMIT 10`,
    )
    .all(workspace) as any[];

  // Read existing MEMORY.md
  const existingMemory = existsSync(memoryMdPath) ? readFileSync(memoryMdPath, "utf-8") : "";

  if (recentDays.length === 0 && projects.length === 0 && wisdom.length === 0) {
    return false;
  }

  const prompt = `你是长期记忆管理助手。根据最近的每日记录和项目信息，更新 MEMORY.md。

当前 MEMORY.md：
${existingMemory.slice(0, 3000) || "(空)"}

最近 ${recentDays.length} 天的记录：
${recentDays.join("\n\n---\n\n") || "(无)"}

活跃项目：
${JSON.stringify(projects.map((p: any) => ({ name: p.name, status: p.status })))}

经验智慧：
${JSON.stringify(wisdom.map((w: any) => ({ type: w.wisdom_type, title: w.title, desc: w.description?.slice(0, 80) })))}

生成更新后的 MEMORY.md 内容，JSON 格式（只返回JSON）：
{
  "core_tasks": "当前核心任务描述",
  "active_projects": [{"name":"项目名","status":"状态","next":"下一步"}],
  "key_decisions": ["重要决定1","..."],
  "lessons_learned": ["经验1","..."],
  "contacts": [{"name":"人名","role":"角色"}],
  "update_note": "本次更新了什么"
}

规则：
- 保留 MEMORY.md 中仍然有效的信息
- 合并新增内容，去除过时信息
- 简洁为主，MEMORY.md 不超过 50 行`;

  try {
    const result = await ollamaGenerate<{
      core_tasks: string;
      active_projects: Array<{ name: string; status: string; next: string }>;
      key_decisions: string[];
      lessons_learned: string[];
      contacts: Array<{ name: string; role: string }>;
      update_note: string;
    }>(ollamaConfig, prompt, { numPredict: 2048, temperature: 0.1 });

    const lines: string[] = [];
    if (result.core_tasks) {
      lines.push(`# 核心任务`, "", result.core_tasks, "");
    }
    if (result.active_projects?.length > 0) {
      lines.push("## 活跃项目", "");
      for (const p of result.active_projects) {
        lines.push(`### ${p.name}`);
        lines.push(`状态：${p.status}`);
        if (p.next) lines.push(`下一步：${p.next}`);
        lines.push("");
      }
    }
    if (result.key_decisions?.length > 0) {
      lines.push("## 重要决定", "");
      for (const d of result.key_decisions) lines.push(`- ${d}`);
      lines.push("");
    }
    if (result.lessons_learned?.length > 0) {
      lines.push("## 经验教训", "");
      for (const l of result.lessons_learned) lines.push(`- ${l}`);
      lines.push("");
    }
    if (result.contacts?.length > 0) {
      lines.push("## 相关人员", "");
      for (const c of result.contacts) lines.push(`- **${c.name}**：${c.role}`);
      lines.push("");
    }
    lines.push(
      "---",
      `> 最后更新：${new Date().toISOString().slice(0, 16)} | ${result.update_note ?? ""}`,
    );

    writeFileSync(memoryMdPath, lines.join("\n"), "utf-8");
    return true;
  } catch {
    return false;
  }
}

// ── Step 3: Cleanup ──

function cleanOldSessionLogs(memoryDir: string, retentionDays: number): number {
  if (!existsSync(memoryDir)) return 0;

  const cutoff = Date.now() - retentionDays * 86400000;
  let cleaned = 0;

  for (const f of readdirSync(memoryDir)) {
    if (!f.endsWith(".md")) continue;
    // Only clean session logs (YYYY-MM-DD-xxx.md), not daily summaries (YYYY-MM-DD.md)
    if (!/^\d{4}-\d{2}-\d{2}-.+\.md$/.test(f)) continue;

    const filePath = join(memoryDir, f);
    try {
      const stat = statSync(filePath);
      if (stat.mtimeMs < cutoff) {
        unlinkSync(filePath);
        cleaned++;
      }
    } catch {
      // skip
    }
  }

  return cleaned;
}

function cleanOldRebirthPackages(db: DatabaseSync, retentionDays: number): number {
  const cutoff = new Date(Date.now() - retentionDays * 86400000).toISOString();
  try {
    const result = db.prepare("DELETE FROM rebirth_packages WHERE created_at < ?").run(cutoff);
    return result.changes;
  } catch {
    return 0;
  }
}

function cleanOldToolResults(workspaceDir: string, retentionDays: number): number {
  const toolResultsDir = join(workspaceDir, "tool-results");
  if (!existsSync(toolResultsDir)) return 0;

  const cutoff = Date.now() - retentionDays * 86400000;
  let cleaned = 0;

  for (const f of readdirSync(toolResultsDir)) {
    const filePath = join(toolResultsDir, f);
    try {
      const stat = statSync(filePath);
      if (stat.mtimeMs < cutoff) {
        unlinkSync(filePath);
        cleaned++;
      }
    } catch {
      // skip
    }
  }

  return cleaned;
}

// ── Trigger check ──

let lastConsolidationMs = 0;

export function shouldRunConsolidation(nowMs?: number): boolean {
  const now = nowMs ?? Date.now();
  if (now - lastConsolidationMs < CONSOLIDATION_INTERVAL_MS) return false;

  // Only run between 2:00-5:00 local time
  const hour = new Date(now).getHours();
  return hour >= 2 && hour < 5;
}

export function markConsolidationRan(): void {
  lastConsolidationMs = Date.now();
}
