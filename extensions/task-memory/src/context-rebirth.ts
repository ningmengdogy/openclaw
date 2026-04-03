import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { rebuildTaskState } from "./context-assembly";
import { runDistillation, type DistillRequest, type DistillResponse } from "./distillation-worker";
import type { OllamaConfig } from "./ollama";
import { ollamaGenerateJSON } from "./ollama";

// ── Types ───────────────────────────────────────────────────

interface RebirthPackageRow {
  id: number;
  session_id: string;
  trigger_pct: number;
  core_conclusions: string | null;
  task_changes: string | null;
  fact_updates: string | null;
  current_topic: string | null;
  final_package: string | null;
  created_at: string;
}

export interface RebirthResult {
  handoverContext: string;
  taskStateUpdated: boolean;
}

// ── Trigger distillation (can run in-process or in worker) ──

/**
 * Trigger a distillation pass. For production, use triggerDistillationInWorker.
 * This in-process version is used for testing and fallback.
 */
export async function triggerDistillation(params: {
  db: DatabaseSync;
  sessionId: string;
  triggerPct: number;
  conversationSegment: string;
  previousSummary?: string;
  existingProjects: Array<{ id: string; name: string; aliases: string[]; status: string }>;
  ollamaConfig: OllamaConfig;
}): Promise<number> {
  const result = await runDistillation({
    ollamaConfig: params.ollamaConfig,
    triggerPct: params.triggerPct,
    conversationSegment: params.conversationSegment,
    previousSummary: params.previousSummary,
    existingProjects: params.existingProjects,
  });

  const insertResult = params.db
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
  if (result.newProgress.length > 0) {
    const insertStmt = params.db.prepare(
      `INSERT INTO project_progress (project_id, session_id, work_done, discovery, blockers, next_actions, significance)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const p of result.newProgress) {
      if (!p.work_done) continue;
      const nameLower = p.project_name.toLowerCase();
      const matched = params.existingProjects.find(
        (proj) =>
          proj.name.toLowerCase() === nameLower ||
          proj.aliases.some((a: string) => a.toLowerCase() === nameLower),
      );
      if (!matched) continue;
      try {
        insertStmt.run(
          matched.id,
          params.sessionId,
          p.work_done,
          p.discovery ?? null,
          p.blockers ?? null,
          p.next_actions ?? null,
          p.significance ?? 0.5,
        );
      } catch {
        // Skip individual insert failures
      }
    }
  }

  return Number(insertResult.lastInsertRowid);
}

/**
 * Trigger distillation in a worker thread (non-blocking).
 * Returns a promise that resolves when the worker finishes.
 */
export function triggerDistillationInWorker(params: {
  dbPath: string;
  sessionId: string;
  triggerPct: number;
  conversationSegment: string;
  previousSummary?: string;
  existingProjects: Array<{ id: string; name: string; aliases: string[]; status: string }>;
  ollamaConfig: OllamaConfig;
}): Promise<DistillResponse> {
  const timeoutMs = (params.ollamaConfig.timeoutMs ?? 60_000) + 30_000; // model timeout + 30s buffer

  return new Promise((resolve, reject) => {
    const workerPath = join(dirname(fileURLToPath(import.meta.url)), "distillation-worker.ts");
    let settled = false;

    const worker = new Worker(workerPath, {
      execArgv: ["--experimental-strip-types", "--no-warnings"],
    });

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        worker.terminate();
        resolve({
          type: "error",
          triggerPct: params.triggerPct,
          error: `Worker timed out after ${timeoutMs}ms`,
        });
      }
    }, timeoutMs);

    worker.on("message", (msg: DistillResponse) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        worker.terminate();
        resolve(msg);
      }
    });

    worker.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        worker.terminate();
        reject(err);
      }
    });

    worker.on("exit", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({
          type: "error",
          triggerPct: params.triggerPct,
          error: `Worker exited with code ${code} without sending a response`,
        });
      }
    });

    const request: DistillRequest = {
      type: "distill",
      dbPath: params.dbPath,
      ollamaConfig: params.ollamaConfig,
      sessionId: params.sessionId,
      triggerPct: params.triggerPct,
      conversationSegment: params.conversationSegment,
      previousSummary: params.previousSummary,
      existingProjects: params.existingProjects,
    };

    worker.postMessage(request);
  });
}

// ── Get packages for a session ──────────────────────────────

export function getSessionPackages(db: DatabaseSync, sessionId: string): RebirthPackageRow[] {
  return db
    .prepare("SELECT * FROM rebirth_packages WHERE session_id = ? ORDER BY trigger_pct ASC")
    .all(sessionId) as RebirthPackageRow[];
}

// ── Execute Rebirth (merge + rebuild) ───────────────────────

const MERGE_PROMPT = (packagesJson: string) => `\
合并三次蒸馏结果，去重，生成最终交接包（严格控制在300 tokens以内）。

三次蒸馏结果：
${packagesJson}

返回 JSON（只返回JSON，不要其他内容）：
{
  "handover_text": "给下一个上下文的交接文本，300tokens以内，包含：当前话题、重要结论、任务状态变更、下一步",
  "merged_task_changes": [],
  "merged_fact_updates": []
}`;

/**
 * Execute Context Rebirth:
 * 1. Merge distillation packages using 9b
 * 2. Rebuild TASK_STATE.md
 * 3. Return handover context for the new context window
 */
export async function executeRebirth(params: {
  db: DatabaseSync;
  sessionId: string;
  taskStatePath: string;
  mergeModelConfig: OllamaConfig;
}): Promise<RebirthResult> {
  const { db, sessionId, taskStatePath, mergeModelConfig } = params;

  const packages = getSessionPackages(db, sessionId);

  if (packages.length === 0) {
    return { handoverContext: "", taskStateUpdated: false };
  }

  // Build summary of packages for merging
  const packagesForMerge = packages.map((p) => ({
    trigger_pct: p.trigger_pct,
    core_conclusions: p.core_conclusions,
    task_changes: p.task_changes ? JSON.parse(p.task_changes) : [],
    fact_updates: p.fact_updates ? JSON.parse(p.fact_updates) : [],
    current_topic: p.current_topic,
  }));

  let handoverText: string;

  try {
    // Use 9b to merge (fast, ~2s)
    const merged = await ollamaGenerateJSON<{
      handover_text: string;
      merged_task_changes: unknown[];
      merged_fact_updates: unknown[];
    }>(mergeModelConfig, MERGE_PROMPT(JSON.stringify(packagesForMerge)));

    handoverText = merged.handover_text;

    // Store final package in the last rebirth record
    const lastPackage = packages[packages.length - 1];
    db.prepare("UPDATE rebirth_packages SET final_package = ? WHERE id = ?").run(
      JSON.stringify(merged),
      lastPackage.id,
    );
  } catch {
    // Fallback: concatenate core conclusions
    handoverText = packages
      .map((p) => p.core_conclusions)
      .filter(Boolean)
      .join(" ");
    if (handoverText.length > 500) {
      handoverText = handoverText.slice(0, 497) + "...";
    }
  }

  // Rebuild TASK_STATE.md
  rebuildTaskState(db, taskStatePath);

  return {
    handoverContext: handoverText,
    taskStateUpdated: true,
  };
}

// ── Context Monitor ─────────────────────────────────────────

/**
 * Monitors context usage and triggers proactive distillation at 30% and 60%.
 *
 * The final (90%) distillation is NOT triggered here — it runs inside the
 * `before_compaction` hook using the full conversation messages provided by
 * the system, which is both more complete and avoids duplicate work with the
 * system's own compaction summarisation at ~94%.
 */
export class ContextMonitor {
  private triggered = new Set<number>();
  private _lastSummary: string | undefined;
  private busy = false;

  constructor(
    public readonly sessionId: string,
    private readonly dbPath: string,
    private readonly ollamaConfig: OllamaConfig,
    private readonly existingProjects: Array<{
      id: string;
      name: string;
      aliases: string[];
      status: string;
    }>,
    private readonly logger?: { info?: (...args: any[]) => void; warn?: (...args: any[]) => void },
  ) {}

  /**
   * Check context usage and trigger distillation if 30% or 60% threshold crossed.
   * Returns true if a distillation was triggered.
   */
  async checkAndTrigger(params: {
    contextTokensUsed: number;
    contextWindow: number;
    getConversationSegment: (fromPct: number, toPct: number) => string;
  }): Promise<boolean> {
    if (this.busy) return false;

    const pct = (params.contextTokensUsed / params.contextWindow) * 100;
    let targetPct: 30 | 60 | null = null;

    if (pct >= 60 && !this.triggered.has(60)) targetPct = 60;
    else if (pct >= 30 && !this.triggered.has(30)) targetPct = 30;

    if (!targetPct) return false;

    this.busy = true;
    this.triggered.add(targetPct);

    const fromPct = targetPct === 30 ? 0 : 30;
    const segment = params.getConversationSegment(fromPct, targetPct);

    this.logger?.info?.(`task-memory: triggering ${targetPct}% distillation`);

    try {
      this.logger?.info?.(
        `task-memory: worker starting for ${targetPct}% (timeout=${this.ollamaConfig.timeoutMs}ms)`,
      );
      const response = await triggerDistillationInWorker({
        dbPath: this.dbPath,
        sessionId: this.sessionId,
        triggerPct: targetPct,
        conversationSegment: segment,
        previousSummary: this._lastSummary,
        existingProjects: this.existingProjects,
        ollamaConfig: this.ollamaConfig,
      });
      this.logger?.info?.(`task-memory: worker responded for ${targetPct}%: type=${response.type}`);

      if (response.type === "done") {
        // Update summary for next pass
        const db = new (await import("node:sqlite")).DatabaseSync(this.dbPath);
        const row = db
          .prepare("SELECT core_conclusions FROM rebirth_packages WHERE id = ?")
          .get(response.packageId!) as any;
        db.close();
        if (row) this._lastSummary = row.core_conclusions;

        this.logger?.info?.(
          `task-memory: ${targetPct}% distillation done (package #${response.packageId})`,
        );
      } else {
        this.logger?.info?.(`task-memory: ${targetPct}% distillation failed: ${response.error}`);
        this.triggered.delete(targetPct); // allow retry on next check
      }
    } catch (err) {
      this.logger?.info?.(`task-memory: ${targetPct}% distillation error: ${String(err)}`);
      this.triggered.delete(targetPct); // allow retry on next check
    } finally {
      this.logger?.info?.(`task-memory: ${targetPct}% distillation complete, busy=false`);
      this.busy = false;
    }

    return true;
  }

  /** Summary from the last successful distillation pass (used as previousSummary for the next). */
  get lastSummary(): string | undefined {
    return this._lastSummary;
  }

  get triggeredPcts(): Set<number> {
    return new Set(this.triggered);
  }
}
